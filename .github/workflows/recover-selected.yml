name: Khoi phuc chon loc tu ban sao luu Drive

on:
  workflow_dispatch:
    inputs:
      mode:
        description: 'diff = so sánh 2 bản | list = liệt kê 1 bản | restore = khôi phục chọn lọc'
        required: true
        default: 'diff'
        type: choice
        options: [diff, list, restore]
      file_a:
        description: 'Bản A (CŨ / bản dùng để khôi phục), ví dụ smartqc-backup-2026-11-17T23-42-06-748Z.bin'
        required: true
      file_b:
        description: 'Bản B (MỚI) - chỉ cần khi mode = diff'
        required: false
      keys:
        description: 'restore: các khối dữ liệu cần lấy lại, ví dụ qcDyeMedia,qcReagent'
        required: false
      collections:
        description: 'restore: các nhóm phiếu cần lấy lại những phiếu đang thiếu (tùy chọn)'
        required: false
      apply:
        description: 'restore: false = chỉ xem trước, true = ghi thật'
        required: false
        default: 'false'

concurrency:
  group: recover-selected
  cancel-in-progress: false

permissions:
  contents: read

jobs:
  recover:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Chay
        run: node scripts/recover-selected.mjs
        env:
          REC_MODE: ${{ github.event.inputs.mode }}
          REC_FILE_A: ${{ github.event.inputs.file_a }}
          REC_FILE_B: ${{ github.event.inputs.file_b }}
          REC_KEYS: ${{ github.event.inputs.keys }}
          REC_COLLECTIONS: ${{ github.event.inputs.collections }}
          REC_APPLY: ${{ github.event.inputs.apply }}
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_ANON_KEY: ${{ secrets.SUPABASE_ANON_KEY }}
          SUPABASE_EMAIL: ${{ secrets.SUPABASE_EMAIL }}
          SUPABASE_PASSWORD: ${{ secrets.SUPABASE_PASSWORD }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
          SUPABASE_WORKSPACE_ID: ${{ secrets.SUPABASE_WORKSPACE_ID }}
          GOOGLE_CLIENT_ID: ${{ secrets.GOOGLE_CLIENT_ID }}
          GOOGLE_CLIENT_SECRET: ${{ secrets.GOOGLE_CLIENT_SECRET }}
          GOOGLE_REFRESH_TOKEN: ${{ secrets.GOOGLE_REFRESH_TOKEN }}
          BACKUP_PASSPHRASE: ${{ secrets.BACKUP_PASSPHRASE }}
