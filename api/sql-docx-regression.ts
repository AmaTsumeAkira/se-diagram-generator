import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { buildSqlDocx, SqlDocxInputError } from '../src/utils/sqlDocx.ts'

async function unpack(sql: string, language: 'zh' | 'en' = 'zh') {
  const file = await buildSqlDocx(sql, language)
  assert.ok(file.filename.endsWith('.docx'))
  const zip = await JSZip.loadAsync(file.bytes, { checkCRC32: true })
  for (const path of ['[Content_Types].xml', '_rels/.rels', 'word/styles.xml', 'word/_rels/document.xml.rels']) {
    assert.ok(zip.file(path), path)
  }
  const xml = await zip.file('word/document.xml')!.async('string')
  const tables = [...xml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)].map(m => m[1])
  assert.equal(tables.length, file.tableCount)
  assert.equal(xml.match(/w:instr="SEQ Table"/g)?.length, tables.length)
  const rows = tables.map(table => {
    assert.match(table, /<w:top w:val="single" w:sz="12"/)
    assert.match(table, /<w:bottom w:val="single" w:sz="12"/)
    for (const edge of ['left', 'right', 'insideV', 'insideH']) assert.ok(table.includes(`<w:${edge} w:val="nil"/>`))
    const grid = [...table.matchAll(/<w:gridCol w:w="(\d+)"/g)].map(m => Number(m[1]))
    assert.equal(grid.reduce((sum, width) => sum + width, 0), 9360)
    assert.equal(grid.length, 6)
    return [...table.matchAll(/<w:tr>([\s\S]*?)<\/w:tr>/g)].map(([, row], i) => {
      assert.ok(row.includes('<w:cantSplit/>'))
      assert.equal(row.includes('<w:tblHeader/>'), i === 0)
      assert.equal(row.match(/<w:bottom w:val="single" w:sz="6"/g)?.length ?? 0, i === 0 ? grid.length : 0)
      assert.equal(row.includes('<w:tcBorders>'), i === 0)
      return [...row.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map(([, cell]) =>
        cell.replaceAll('<w:br/>', '\n').replace(/<[^>]+>/g, '').trim())
    })
  })
  assert.equal(file.columnCount, rows.reduce((total, table) => total + table.length - 1, 0))
  return { xml, rows, warnings: file.warnings }
}

const mysql = await unpack(`
  CREATE TABLE users(id INT PRIMARY KEY, login VARCHAR(50) NOT NULL UNIQUE COMMENT '姓名 & 昵称');
  CREATE TABLE roles(id INT PRIMARY KEY);
  CREATE TABLE user_roles (
    user_id INT REFERENCES users(id), role_id INT REFERENCES roles(id),
    quota DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '额度 < 100',
    note VARCHAR(80) DEFAULT 'A&B' COMMENT '</w:t><w:br/>',
    stamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, role_id)
  ) COMMENT='用户角色表';
  INSERT INTO users VALUES (42, 'never-include-data');
`)
assert.equal(mysql.rows.length, 3)
assert.match(mysql.xml, /用户角色表（user_roles）/)
assert.doesNotMatch(mysql.xml, /never-include-data|ON UPDATE/)
assert.deepEqual(mysql.rows[0][0], ['字段名', '数据类型', '键', '可空', '默认值', '说明'])
assert.deepEqual(mysql.rows[0][2], ['login', 'VARCHAR(50)', '唯一', '否', '—', '姓名 &amp; 昵称'])
assert.deepEqual(mysql.rows[2][1], ['user_id', 'INT', '主键\n外键', '否', '—', '引用 users.id'])
assert.deepEqual(mysql.rows[2][2], ['role_id', 'INT', '主键\n外键', '否', '—', '引用 roles.id'])
assert.deepEqual(mysql.rows[2][3], ['quota', 'DECIMAL(12,2)', '—', '否', '0.00', '额度 &lt; 100'])
assert.deepEqual(mysql.rows[2][4].slice(4), ["'A&amp;B'", '&lt;/w:t&gt;&lt;w:br/&gt;'])
assert.equal(mysql.rows[2][5][4], 'CURRENT_TIMESTAMP')

const pg = await unpack(`
  CREATE TABLE sales.items (a INT, b INT, PRIMARY KEY (a, b));
  CREATE TABLE audit.items (tenant INT, origin INT, note TEXT,
    FOREIGN KEY(tenant,origin) REFERENCES sales.items(a,b));
  ALTER TABLE ONLY audit.items ALTER COLUMN note SET DEFAULT 'new'::text;
  ALTER TABLE audit.items ALTER COLUMN note SET NOT NULL, ALTER COLUMN tenant SET NOT NULL;
  ALTER TABLE audit.items ALTER COLUMN tenant DROP NOT NULL;
  COMMENT ON COLUMN audit.items.note IS 'Audit entry';
`, 'en')
assert.match(pg.xml, /audit\.items/)
assert.doesNotMatch(pg.xml, /sales_items|audit_items/)
assert.deepEqual(pg.rows[1][0], ['Field', 'Data type', 'Key', 'Nullable', 'Default', 'Description'])
assert.equal(pg.rows[1][1][5], 'References sales.items.a')
assert.equal(pg.rows[1][2][5], 'References sales.items.b')
assert.equal(pg.rows[1][1][3], 'Yes')
assert.deepEqual(pg.rows[1][3].slice(3), ['No', "'new'::text", 'Audit entry'])

const sqlite = await unpack(`CREATE TABLE [数据表] (item, memo TEXT DEFAULT NULL, owner INT REFERENCES absent(id));`)
assert.deepEqual(sqlite.rows[0][1], ['item', '—', '—', '是', '—', '—'])
assert.equal(sqlite.rows[0][2][4], 'NULL')
assert.equal(sqlite.warnings.length, 1)
assert.doesNotMatch(sqlite.xml, /undefined|absent\.id/)
console.log('PASS native Word tables, three rules, repeatable headers, structured keys, defaults and XML escaping')

for (const sql of ['', 'SELECT 1', 'CREATE TABLE t()', 'CREATE TABLE t(a INT); CREATE TABLE bad(id INT;',
  Array.from({ length: 501 }, (_, i) => 'CREATE TABLE t' + i + '(x INT);').join('\n'),
  'CREATE TABLE t(' + Array.from({ length: 10001 }, (_, i) => 'c' + i + ' INT').join(',') + ')',
]) await assert.rejects(buildSqlDocx(sql), SqlDocxInputError)
console.log('PASS DOCX invalid, incomplete and oversized inputs rejected')
