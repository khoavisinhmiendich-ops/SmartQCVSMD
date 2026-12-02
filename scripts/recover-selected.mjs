// So sánh / khôi phục CHỌN LỌC từ bản sao lưu Google Drive (không ghi đè toàn bộ dữ liệu)
// Chế độ (biến REC_MODE):  list | diff | restore
//   scan    : quét TẤT CẢ bản sao lưu, in số phiếu từng nhóm theo từng ngày -> thấy ngày nào dữ liệu bắt đầu giảm
//   list    : liệt kê các nhóm dữ liệu trong 1 bản sao lưu (REC_FILE_A)
//   diff    : so sánh 2 bản (REC_FILE_A = bản CŨ, REC_FILE_B = bản MỚI) -> thấy mục nào bị mất/giảm
//   restore : đưa lại các mục đã chọn từ REC_FILE_A vào Supabase (mặc định chỉ XEM TRƯỚC; REC_APPLY=true mới ghi)
// Không in nội dung bệnh nhân ra log, chỉ in tên nhóm, số phiếu, dung lượng.
import {
  env, supabaseSession, fetchAllRows, upsertRows, decryptBuffer,
  googleAccessToken, ensureFolder, listBackups,
} from './lib.mjs';

const TABLE = 'smartqc_records';
const KV_ROWS = { qcDyeMedia: ['dyeRows', 'mediaRows'], qcReagent: ['rows'] };
const MODE = (env('REC_MODE', false) || 'diff').toLowerCase();
const APPLY = ['1', 'true', 'yes'].includes(env('REC_APPLY', false).toLowerCase());
const KEYS = env('REC_KEYS', false).split(',').map(s => s.trim()).filter(Boolean);
const COLLS = env('REC_COLLECTIONS', false).split(',').map(s => s.trim()).filter(Boolean);

async function download(token, id) {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Tải file từ Drive lỗi ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function loadBackup(token, files, part, pass) {
  if (!part) throw new Error('Thiếu tên file sao lưu');
  const hit = files.filter(f => f.name.includes(part));
  if (hit.length !== 1) throw new Error(`Tên "${part}" khớp ${hit.length} file trên Drive (cần đúng 1). Hãy gõ đầy đủ hơn.`);
  const raw = decryptBuffer(await download(token, hit[0].id), pass);
  const j = JSON.parse(raw.toString('utf8'));
  const rows = (j.tables && j.tables[TABLE]) || [];
  const map = new Map();
  rows.forEach(r => map.set(`${r.collection}|${r.record_id}`, r));
  return { name: hit[0].name, created: j.created_at, rows, map };
}

const live = r => r && !r.deleted && r.payload !== undefined && r.payload !== null;
const size = p => JSON.stringify(p == null ? null : p).length;

function summarize(b) {
  const g = new Map();
  b.rows.forEach(r => {
    if (!live(r)) return;
    const name = r.collection === '_kv' ? `_kv:${r.record_id}` : r.collection;
    const o = g.get(name) || { n: 0, bytes: 0 };
    o.n++; o.bytes += size(r.payload); g.set(name, o);
  });
  return g;
}

function union(key, cur, old) {
  const fields = KV_ROWS[key];
  if (!fields || !cur || !old || typeof cur !== 'object' || typeof old !== 'object') return null;
  const out = JSON.parse(JSON.stringify(cur));
  Object.keys(old).forEach(f => {
    const a = old[f], b = out[f];
    if (fields.includes(f)) {
      const merged = Array.isArray(b) ? b.slice() : [];
      const sig = new Set(merged.map(x => JSON.stringify(x)));
      const idx = new Map(); merged.forEach((x, i) => { if (x && x.createdAt) idx.set(String(x.createdAt), i); });
      (Array.isArray(a) ? a : []).forEach(x => {
        const sg = JSON.stringify(x); if (sig.has(sg)) return;
        const ck = x && x.createdAt ? String(x.createdAt) : null;
        if (ck && idx.has(ck)) return; // cùng phiếu đã có bản mới hơn trên cloud -> giữ bản cloud
        merged.push(x); sig.add(sg); if (ck) idx.set(ck, merged.length - 1);
      });
      out[f] = merged;
    } else if (Array.isArray(a)) {
      const m = Array.isArray(b) ? b.slice() : []; const sg = new Set(m.map(x => JSON.stringify(x)));
      a.forEach(x => { if (!sg.has(JSON.stringify(x))) { m.push(x); sg.add(JSON.stringify(x)); } }); out[f] = m;
    } else if (a && typeof a === 'object') {
      out[f] = Object.assign({}, a, (b && typeof b === 'object' && !Array.isArray(b)) ? b : {});
    } else if (b === undefined || b === null || b === '') out[f] = a;
  });
  return out;
}

async function main() {
  const pass = env('BACKUP_PASSPHRASE');
  const token = await googleAccessToken();
  const folder = await ensureFolder(token);
  const files = await listBackups(token, folder);
  console.log(`Có ${files.length} bản sao lưu trên Drive.`);

  if (MODE === 'scan') {
    const groups = COLLS.length ? COLLS : ['externalQC', '_kv:qcDyeMedia', '_kv:qcReagent', 'results', 'virologyTCResults', 'virologyTDResults', 'clsReports', 'chemicalMD', 'chemicalVS', 'rapidWaterResults'];
    const cnt = (g, rows) => {
      if (g.startsWith('_kv:')) {
        const key = g.slice(4), r = rows.find(x => x.collection === '_kv' && x.record_id === key && live(x));
        if (!r) return 0;
        return (KV_ROWS[key] || []).reduce((n, f) => n + ((r.payload[f] || []).length), 0);
      }
      return rows.filter(x => x.collection === g && live(x)).length;
    };
    console.log('Số phiếu từng nhóm theo từng bản sao lưu (cũ -> mới):');
    console.log(['bản sao lưu (giờ UTC)'.padEnd(24), 'KB'.padStart(5)].concat(groups.map(g => g.replace('_kv:', '').slice(0, 14).padStart(14))).join(' '));
    for (const f of files.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      try {
        const buf = await download(token, f.id);
        const j = JSON.parse(decryptBuffer(buf, pass).toString('utf8'));
        const rows = (j.tables && j.tables[TABLE]) || [];
        console.log([f.name.replace('smartqc-backup-', '').replace('.bin', '').slice(0, 19).padEnd(24), String(Math.round(buf.length / 1024)).padStart(5)].concat(groups.map(g => String(cnt(g, rows)).padStart(14))).join(' '));
      } catch (e) { console.log(`${f.name}: không đọc được (${e.message})`); }
    }
    return;
  }

  const A = await loadBackup(token, files, env('REC_FILE_A', false), pass);
  console.log(`Bản A: ${A.name} (tạo lúc ${A.created}) - ${A.rows.length} dòng`);

  if (MODE === 'list') {
    [...summarize(A)].sort().forEach(([k, v]) => console.log(`  ${k.padEnd(28)} ${String(v.n).padStart(6)} mục  ${String(v.bytes).padStart(9)} byte`));
    return;
  }

  if (MODE === 'diff') {
    const B = await loadBackup(token, files, env('REC_FILE_B', false), pass);
    console.log(`Bản B: ${B.name} (tạo lúc ${B.created}) - ${B.rows.length} dòng`);
    const sa = summarize(A), sb = summarize(B), names = new Set([...sa.keys(), ...sb.keys()]);
    const out = [];
    names.forEach(k => {
      const a = sa.get(k) || { n: 0, bytes: 0 }, b = sb.get(k) || { n: 0, bytes: 0 };
      if (a.n !== b.n || a.bytes !== b.bytes) out.push({ k, a, b, d: b.bytes - a.bytes });
    });
    out.sort((x, y) => x.d - y.d);
    console.log('\nNhóm dữ liệu KHÁC NHAU giữa A (cũ) và B (mới), sắp theo mức giảm nhiều nhất:');
    console.log('  (mục = số phiếu/dòng; byte = dung lượng dữ liệu chưa nén)');
    out.forEach(o => console.log(`  ${o.k.padEnd(28)} A: ${String(o.a.n).padStart(5)} mục ${String(o.a.bytes).padStart(8)}b  ->  B: ${String(o.b.n).padStart(5)} mục ${String(o.b.bytes).padStart(8)}b   (${o.d >= 0 ? '+' : ''}${o.d})`));
    if (!out.length) console.log('  (không có khác biệt)');
    return;
  }

  if (MODE !== 'restore') throw new Error('REC_MODE phải là list, diff hoặc restore');
  if (!KEYS.length && !COLLS.length) throw new Error('Chưa chọn gì để khôi phục: điền REC_KEYS (ví dụ qcDyeMedia,qcReagent) và/hoặc REC_COLLECTIONS');

  const session = await supabaseSession();
  const wsEnv = env('SUPABASE_WORKSPACE_ID', false);
  const wsSet = new Set(A.rows.map(r => r.workspace_id).filter(Boolean));
  const ws = wsEnv || (wsSet.size === 1 ? [...wsSet][0] : '');
  if (!ws) throw new Error('Bản sao lưu có nhiều workspace: hãy đặt secret SUPABASE_WORKSPACE_ID');
  const cur = await fetchAllRows(session, TABLE, `&workspace_id=eq.${encodeURIComponent(ws)}`);
  const curMap = new Map(cur.map(r => [`${r.collection}|${r.record_id}`, r]));
  const now = new Date().toISOString();
  const up = [];

  for (const k of KEYS) {
    const old = A.map.get(`_kv|${k}`);
    if (!live(old)) { console.log(`- ${k}: KHÔNG có trong bản A -> bỏ qua`); continue; }
    const c = curMap.get(`_kv|${k}`);
    let payload;
    if (!live(c)) payload = old.payload;
    else {
      payload = union(k, c.payload, old.payload);
      if (!payload) { console.log(`- ${k}: hiện đã có dữ liệu và chưa hỗ trợ gộp tự động -> bỏ qua để không ghi đè`); continue; }
    }
    const before = live(c) ? Object.fromEntries((KV_ROWS[k] || []).map(f => [f, (c.payload[f] || []).length])) : '(chưa có)';
    const after = Object.fromEntries((KV_ROWS[k] || []).map(f => [f, (payload[f] || []).length]));
    console.log(`- ${k}: hiện tại ${JSON.stringify(before)} -> sau khôi phục ${JSON.stringify(after)}`);
    up.push({ workspace_id: ws, collection: '_kv', record_id: k, payload, deleted: false, updated_at: now, updated_by: 'khoi-phuc' });
  }
  for (const col of COLLS) {
    let add = 0;
    A.rows.filter(r => r.collection === col && live(r)).forEach(r => {
      const c = curMap.get(`${col}|${r.record_id}`);
      if (live(c)) return; // đã có -> giữ bản hiện tại
      up.push({ workspace_id: ws, collection: col, record_id: r.record_id, payload: r.payload, deleted: false, updated_at: now, updated_by: 'khoi-phuc' }); add++;
    });
    console.log(`- ${col}: khôi phục ${add} phiếu đang thiếu/đã bị xóa so với bản A`);
  }

  if (!up.length) { console.log('Không có gì cần khôi phục.'); return; }
  if (!APPLY) { console.log(`\nCHẠY THỬ: sẽ ghi ${up.length} dòng. Chưa ghi gì. Đặt REC_APPLY=true để thực hiện.`); return; }
  for (let i = 0; i < up.length; i += 100) await upsertRows(session, TABLE, up.slice(i, i + 100));
  console.log(`\nĐÃ GHI ${up.length} dòng vào Supabase. Mở app (bản mới) để các máy tự nhận lại dữ liệu.`);
}

main().catch(e => { console.error('LỖI:', e.message); process.exit(1); });
