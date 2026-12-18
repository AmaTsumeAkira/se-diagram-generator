import assert from 'node:assert/strict'
import { parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { runSqlProbes } from './sql-compat-probe.ts'

// Audit fixtures remain independent. Regressing a supported case must fail CI.
const probes = runSqlProbes()
assert.deepEqual(probes.filter(p => !p.pass), [])
console.log('PASS', probes.length, 'SQL dialect fixtures, semantics and negative controls')

function physical(sql: string, warningCount = 0) {
  const parsed = parseSql(sql)
  assert.deepEqual(parsed.errors, [], sql)
  assert.equal(parsed.warnings.length, warningCount, JSON.stringify(parsed.warnings))
  const config = sqlToERConfig(parsed, { mergeManyToMany: false })
  assert.equal(new Set(config.relationships.map(r => r.id)).size, config.relationships.length)
  return { ...parsed, ...config }
}

const prefix = 'CREATE TABLE parent(a INTEGER, b INTEGER, PRIMARY KEY(a,b));'
const composite = prefix + 'CREATE TABLE item(x INT, y INT, FOREIGN KEY(x,y) REFERENCES parent);'
for (const [index, expected] of [
  ['CREATE UNIQUE INDEX idx ON item(y DESC, x COLLATE BINARY)', '1'],
  ['CREATE UNIQUE INDEX idx ON item(x)', '1'],
  ['CREATE UNIQUE INDEX idx ON item(x) WHERE x>0', 'N'],
  ['ALTER TABLE item ADD CONSTRAINT name UNIQUE (x,y)', '1'],
  ['CREATE INDEX idx ON item(x,y)', 'N'],
] as const) {
  const result = physical(composite + index)
  assert.deepEqual(result.tables[1].foreignKeys[0].refColumns, ['a', 'b'])
  assert.deepEqual(result.relationships.map(r => r.targetCardinality), [expected])
}
const dump = physical(`
  CREATE TABLE child(owner INT);
  CREATE TABLE parent(id INT);
  ALTER TABLE child ADD FOREIGN KEY(owner) REFERENCES parent, ADD UNIQUE (owner);
  ALTER TABLE parent ADD PRIMARY KEY (id);
  ALTER TABLE child ADD COLUMN IF NOT EXISTS owner INT, ADD COLUMN reviewer INT REFERENCES parent;
`)
assert.deepEqual(dump.tables[0].columns.map(c => c.name), ['owner', 'reviewer'])
assert.deepEqual(dump.relationships.map(r => r.targetCardinality), ['1', 'N'])
assert.equal(dump.tables[0].columns[1].references?.column, 'id')
console.log('PASS deferred composite key resolution, independent indexes, partial indexes and ALTER additions')

const malformed = physical(prefix + `
  CREATE TABLE child(id INT, bad INT, good1 INT, good2 INT,
    FOREIGN KEY(bad) REFERENCES parent(nonexistent),
    FOREIGN KEY(missing) REFERENCES parent(a),
    FOREIGN KEY(id) REFERENCES parent,
    FOREIGN KEY(good1,good2) REFERENCES parent(a,b));
`, 3)
assert.equal(malformed.tables[1].foreignKeys.filter(fk => fk.unresolved).length, 3)
assert.equal(malformed.relationships.length, 1)
assert.deepEqual(malformed.relationships.map(r => r.id), ['rel_child_good1,good2'])
assert.match(malformed.warnings.join('\n'), /nonexistent/)
assert.equal(physical('CREATE TABLE p(id INT); CREATE TABLE c(pid INT REFERENCES p);', 1).relationships.length, 0)
assert.equal(physical('CREATE TABLE p(id INT PRIMARY KEY); CREATE TABLE c(x INT, FOREIGN KEY (x));', 1).tables[1].columns.length, 1)
assert.equal(physical('CREATE TABLE p(id INT PRIMARY KEY); CREATE TABLE c(p_id INT);').relationships.length, 0)
assert.equal(physical('CREATE TABLE p(id INT PRIMARY KEY); CREATE TABLE c(pid INT, KEY(pid), FOREIGN KEY(pid) REFERENCES p(id));')
  .relationships[0].targetCardinality, 'N')
console.log('PASS partial input keeps valid relationships and warns about missing or mismatched columns')

const quoted = physical(`
  CREATE TABLE "a.b"("id" INT PRIMARY KEY);
  CREATE TABLE a.b(id INT PRIMARY KEY);
  CREATE TABLE c("p,id" INT UNIQUE REFERENCES "a.b", p INT REFERENCES a.b(id), id INT);
  COMMENT ON COLUMN c."p,id" IS '引用字段';
`)
assert.deepEqual(quoted.relationships.map(r => [r.sourceTable, r.targetCardinality]), [['a.b', '1'], ['b', 'N']])
assert.deepEqual(quoted.tables.map(t => t.qualifiedName), ['"a.b"', 'a.b', 'c'])
assert.deepEqual(quoted.nodes.find(n => n.id === 'ent_c')!.fields?.filter(f => f.fk).map(f => f.name), ['p,id', 'p'])
assert.equal(quoted.tables[2].foreignKeys[0].comment, '引用字段')
const multi = physical(`
  CREATE TABLE p(id INT PRIMARY KEY, code INT UNIQUE);
  CREATE TABLE q(id INT PRIMARY KEY);
  CREATE TABLE c(owner INT REFERENCES p(id) REFERENCES q(id), FOREIGN KEY(owner) REFERENCES p(code));
`)
assert.deepEqual(multi.relationships.map(r => r.sourceTable), ['p', 'q', 'p'])
assert.equal(multi.relationships[0].id, 'rel_c_owner')
assert.equal(multi.edges.length, 6)
console.log('PASS quoted delimiters and distinct targets of the same foreign-key column')

const mysql = physical(`
  CREATE TABLE \`app\`.\`orders\` (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    total DECIMAL(12,2) DEFAULT -0.50 NOT NULL COMMENT '应付金额',
    status ENUM('DEFAULT','paid') DEFAULT 'paid' COMMENT '订单状态',
    note VARCHAR(128) DEFAULT 'it''s DEFAULT, NOT NULL' COMMENT '备注',
    updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    flag BIT(1) DEFAULT b'0',
    other TEXT /* DEFAULT 99 */ COMMENT 'DEFAULT 88'
  ) COMMENT='订单表';
`).tables[0]
assert.equal(mysql.qualifiedName, 'app.orders')
assert.equal(mysql.comment, '订单表')
assert.deepEqual(mysql.columns.map(c => c.defaultValue), [
  undefined, '-0.50', "'paid'", "'it''s DEFAULT, NOT NULL'", 'CURRENT_TIMESTAMP(3)', "b'0'", undefined,
])
assert.deepEqual(mysql.columns.map(c => c.isNotNull), [true, true, false, false, false, false, false])
assert.equal(mysql.columns[0].type, 'BIGINT UNSIGNED')
assert.equal(mysql.columns[1].type, 'DECIMAL(12,2)')
assert.equal(mysql.columns[1].comment, '应付金额')
assert.equal(mysql.columns[2].type, "ENUM('DEFAULT','paid')")

const pg = physical(`
  CREATE TABLE "sales"."orders" (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    data JSONB DEFAULT '{"x": "a,b"}'::jsonb NOT NULL,
    message TEXT DEFAULT $tag$DEFAULT NULL, ); CREATE TABLE ignored(id INT);$tag$,
    at TIMESTAMP WITH TIME ZONE DEFAULT (now() + interval '1 day'),
    enabled BOOLEAN DEFAULT TRUE,
    duration TIME(3) WITHOUT TIME ZONE,
    tags "sales"."OrderTag"[] DEFAULT '{}'::"sales"."OrderTag"[]
  );
  CREATE TABLE "audit"."orders" (
    "row id" BIGINT PRIMARY KEY,
    owner BIGINT REFERENCES "sales"."orders"(id) ON DELETE SET DEFAULT
  );
  ALTER TABLE ONLY "audit".orders ALTER COLUMN "row id" SET DEFAULT nextval('audit.orders_seq'::regclass);
  ALTER TABLE sales.orders ALTER enabled DROP DEFAULT;
  COMMENT ON COLUMN sales.orders.data IS '订单详情';
`)
assert.deepEqual(pg.tables.map(t => t.name), ['sales_orders', 'audit_orders'])
assert.deepEqual(pg.tables.map(t => t.qualifiedName), ['sales.orders', 'audit.orders'])
assert.deepEqual(pg.tables[0].columns.map(c => c.defaultValue), [
  undefined, `'{"x": "a,b"}'::jsonb`, '$tag$DEFAULT NULL, ); CREATE TABLE ignored(id INT);$tag$',
  "(now() + interval '1 day')", undefined, undefined, `'{}'::"sales"."OrderTag"[]`,
])
assert.equal(pg.tables[0].columns[1].comment, '订单详情')
assert.equal(pg.tables[0].columns[3].type, 'TIMESTAMP WITH TIME ZONE')
assert.equal(pg.tables[0].columns[5].type, 'TIME(3) WITHOUT TIME ZONE')
assert.equal(pg.tables[0].columns[6].type, '"sales"."OrderTag"[]')
assert.deepEqual(pg.tables[1].columns.map(c => c.defaultValue), ["nextval('audit.orders_seq'::regclass)", undefined])
assert.equal(pg.relationships[0].sourceTable, 'sales_orders')

const sqlite = physical(`
  CREATE TABLE [字典] (
    id INTEGER PRIMARY KEY,
    label TEXT DEFAULT '' CHECK (id IS NOT NULL),
    detail TEXT DEFAULT NULL,
    stamp TEXT DEFAULT(strftime('%Y-%m-%d %H:%M:%S', 'now')),
    counter DEFAULT 9223372036854775807
  );
  ALTER TABLE [字典] ADD COLUMN memo TEXT DEFAULT '中文' COLLATE NOCASE;
`).tables[0]
assert.equal(sqlite.qualifiedName, '字典')
assert.deepEqual(sqlite.columns.map(c => c.defaultValue), [
  undefined, "''", 'NULL', "(strftime('%Y-%m-%d %H:%M:%S', 'now'))", '9223372036854775807', "'中文'",
])
assert.equal(sqlite.columns[1].isNotNull, false)
assert.equal(sqlite.columns[4].type, '')
console.log('PASS SQL dictionary metadata, qualified names, literal and expression defaults across MySQL, PostgreSQL and SQLite')
