import ExcelJS from 'exceljs';
import { loadConfig } from '../config/env.js';
import { createContainer } from '../container.js';
import { wrapSqliteDb, type AsyncDb } from '../database/async-db.js';
import { openDatabase } from '../database/connection.js';
import { runMigrations } from '../database/migrations/index.js';
import { openPostgresDatabase } from '../database/pg.js';
import { SYSTEM_ACTOR } from '../services/audit.service.js';

function cellStr(cell: ExcelJS.Cell): string {
  let v: unknown = cell?.value;
  if (v && typeof v === 'object' && 'richText' in v) {
    v = (v as { richText: Array<{ text: string }> }).richText.map((x) => x.text).join('');
  } else if (v && typeof v === 'object' && 'result' in v) {
    v = (v as { result: unknown }).result;
  }
  return v === null || v === undefined ? '' : String(v).trim();
}

async function main(): Promise<void> {
  const filePath = process.argv[2]?.trim() || process.env.BD_SCHEDULE_XLSX_PATH?.trim();
  if (!filePath) {
    throw new Error(
      'Vui lòng truyền đường dẫn file Excel qua tham số CLI hoặc biến môi trường BD_SCHEDULE_XLSX_PATH.',
    );
  }
  const sheetName = process.argv[3] ?? 'Tuần 47';
  const department = process.argv[4] ?? 'BD';

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.getWorksheet(sheetName);
  if (!ws) {
    throw new Error(`Không tìm thấy sheet "${sheetName}" trong file ${filePath}`);
  }

  const rows: Array<{ tt: number; fullName: string; rawCode: string; position: string | null }> = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const tt = cellStr(ws.getRow(r).getCell(2));
    const fullName = cellStr(ws.getRow(r).getCell(3)).replace(/\s+/g, ' ');
    const rawCode = cellStr(ws.getRow(r).getCell(4));
    const pos = cellStr(ws.getRow(r).getCell(5)).replace(/\s+/g, ' ');
    if (/^\d+$/.test(tt) && fullName) {
      rows.push({
        tt: Number(tt),
        fullName,
        rawCode,
        position: pos.length > 0 ? pos : null,
      });
    }
  }

  const config = loadConfig();
  let asyncDb: AsyncDb;
  if (config.dbDriver === 'postgres') {
    if (!config.databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=postgres');
    }
    asyncDb = openPostgresDatabase(config.databaseUrl);
  } else {
    const sqliteDb = openDatabase(config.databasePath, { busyTimeoutMs: config.dbBusyTimeoutMs });
    runMigrations(sqliteDb);
    asyncDb = wrapSqliteDb(sqliteDb);
  }
  try {
    const container = createContainer(asyncDb, config);
    await container.init();

    let createdCount = 0;
    let updatedCount = 0;
    let tempIndex = 0;
    const tempAssigned: Array<{ code: string; fullName: string; position: string | null }> = [];

    for (const item of rows) {
      const isValidOfficialCode = /^[A-Za-z0-9._-]{1,32}$/.test(item.rawCode);
      let employeeCode: string;
      if (isValidOfficialCode) {
        employeeCode = item.rawCode;
      } else {
        tempIndex += 1;
        employeeCode = `${department}_NEW_${String(tempIndex).padStart(2, '0')}`;
        tempAssigned.push({ code: employeeCode, fullName: item.fullName, position: item.position });
      }

      const existing = await container.services.employees.findByCode(employeeCode);
      if (existing) {
        await container.services.employees.update(
          existing.id,
          {
            fullName: item.fullName,
            department,
            position: item.position,
          },
          SYSTEM_ACTOR,
        );
        updatedCount += 1;
      } else {
        await container.services.employees.create(
          {
            employeeCode,
            fullName: item.fullName,
            department,
            position: item.position,
          },
          SYSTEM_ACTOR,
        );
        createdCount += 1;
      }
    }

    console.log(`✅ Import hoàn tất cho phòng ban "${department}" (sheet "${sheetName}"):`);
    console.log(`   - Tổng số dòng đọc được : ${rows.length}`);
    console.log(`   - Tạo mới               : ${createdCount}`);
    console.log(`   - Cập nhật đã tồn tại   : ${updatedCount}`);
    if (tempAssigned.length > 0) {
      console.log('   - Danh sách NV chưa có mã chính thức (đã cấp mã tạm):');
      for (const t of tempAssigned) {
        console.log(`     * ${t.code} | ${t.fullName} | ${t.position ?? '—'}`);
      }
    }
  } finally {
    await asyncDb.close();
  }
}

main().catch((err) => {
  console.error('❌ Import thất bại:', err);
  process.exit(1);
});
