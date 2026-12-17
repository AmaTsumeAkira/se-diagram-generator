import assert from 'node:assert/strict'
import { once } from 'node:events'
import { parseConfigPatch } from '../src/utils/configSerialize.ts'
import { measureErLayout } from '../src/utils/erLayoutQuality.ts'
import { buildErModel, parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'
import { createApi } from './http.ts'

const a = 'CREATE TABLE a(id INT PRIMARY KEY);'
const b = 'CREATE TABLE b(id INT PRIMARY KEY);'
const ab = 'CREATE TABLE ab(a_id INT REFERENCES a(id), b_id INT REFERENCES b(id), PRIMARY KEY(a_id,b_id));'
const complete = parseSql(a + b + ab)
const merged = buildErModel(complete.tables)
assert.deepEqual(merged.entities.map(t => t.name), ['a', 'b'])
assert.deepEqual(merged.relationships.map(r => [r.sourceCardinality, r.targetCardinality]), [['M', 'N']])
const physical = sqlToERConfig(complete, { mergeManyToMany: false })
assert.equal(physical.relationships.length, 2)
assert.deepEqual(physical.nodes.filter(n => n.junction).map(n => n.id), ['ent_ab'])
const restricted = parseSql(a + b + ab.replace('a_id INT', 'a_id INT UNIQUE'))
assert.equal(buildErModel(restricted.tables).entities.length, 3, 'A unique FK cannot become a many-to-many relationship')

const partial = parseSql(a + ab)
const config = sqlToERConfig(partial)
assert.ok(parseConfigPatch(JSON.stringify({ er: config }))?.er)
assert.deepEqual(config.relationships.map(r => [r.sourceTable, r.targetTable]), [['a', 'ab']])
assert.ok(config.nodes.find(n => n.id === 'ent_ab')?.fields?.find(f => f.name === 'b_id')?.fk)
assert.equal(partial.warnings.length, 1)
const referenced = parseSql(a + b + ab +
  'CREATE TABLE events(id INT PRIMARY KEY, f1 INT, f2 INT, FOREIGN KEY(f1,f2) REFERENCES ab(a_id,b_id));')
assert.deepEqual(buildErModel(referenced.tables).relationships.map(r => [r.sourceTable, r.targetTable]),
  [['a', 'ab'], ['b', 'ab'], ['ab', 'events']])
assert.ok(!sqlToERConfig(referenced, { mergeManyToMany: false }).nodes.some(n => n.junction))
console.log('PASS SQL junctions preserve incoming references and missing-parent fields')

const lexical = parseSql(`
  -- CREATE TABLE ignored(id INT);
  /* CREATE TABLE fake(id INT); /* hidden */ ALTER TABLE items ADD FOREIGN KEY(txt) REFERENCES users(id); */
  SELECT 'CREATE TABLE ghost(id INT);';
  DO $fn$ CREATE TABLE fn_ghost(id INT); $fn$;
  CREATE /* inline comment */ TABLE "shop" . [users] ([id] BIGINT PRIMARY KEY);
  -- 商品项目
  CREATE TABLE items (
    txt VARCHAR(50) DEFAULT 'it''s UNIQUE PRIMARY KEY NOT NULL REFERENCES users(id) --,)' ,
    status ENUM('a,b', ')', 'REFERENCES users(id)'),
    user_id BIGINT COMMENT 'not unique; it''s -- descriptive',
    FOREIGN KEY (user_id) REFERENCES "shop"."users"([id]),
    CHECK(status <> 'UNIQUE')
  ) COMMENT='订单;项目';
  COMMENT ON TABLE shop.users IS '用户';
  COMMENT ON COLUMN items.txt IS '普通字段';
  -- COMMENT ON TABLE items IS '错误名称';
  /* ALTER TABLE items ADD FOREIGN KEY(txt) REFERENCES users(id); */
`)
assert.deepEqual(lexical.errors, [])
assert.deepEqual(lexical.warnings, [])
assert.deepEqual(lexical.tables.map(t => t.name), ['users', 'items'])
const [users, items] = lexical.tables
assert.equal(users.comment, '用户')
assert.equal(items.comment, '订单;项目')
assert.equal(items.lineComment, '商品项目')
assert.equal(items.columns.length, 3)
assert.equal(items.columns[0].comment, '普通字段')
assert.ok(!items.columns[0].isPrimaryKey && !items.columns[0].isUnique && !items.columns[0].isNotNull)
assert.equal(items.columns[1].type, "ENUM('a,b', ')', 'REFERENCES users(id)')")
assert.equal(items.foreignKeys[0].comment, "not unique; it's -- descriptive")
assert.deepEqual(buildErModel(lexical.tables).relationships.map(r => r.targetCardinality), ['N'])
assert.ok(parseSql(a + '/* unfinished').errors.length)
assert.ok(parseSql(a + "SELECT 'unfinished").errors.length)
console.log('PASS SQL DDL ignores comments and literals while preserving actual names and constraints')

const mismatch = 'CREATE TABLE shop.users(id INT PRIMARY KEY); CREATE TABLE audit.events(uid INT REFERENCES auth.users(id));'
const missing = parseSql(mismatch)
assert.deepEqual(buildErModel(missing.tables).relationships, [])
assert.match(missing.warnings[0], /auth\.users/)
const schemas = parseSql(mismatch + `
  CREATE TABLE auth.users(id INT PRIMARY KEY);
  CREATE TABLE audit.logs(uid INT UNIQUE, uid2 INT REFERENCES users(id));
  ALTER TABLE ONLY "audit"."logs" ADD CONSTRAINT "owner" FOREIGN KEY ("uid") REFERENCES [shop].[users](id);
  COMMENT ON TABLE absent.users IS 'wrong';
`)
assert.deepEqual(schemas.errors, [])
assert.equal(schemas.warnings.length, 1)
assert.deepEqual(buildErModel(schemas.tables).relationships.map(r => [r.sourceTable, r.targetTable, r.targetCardinality]),
  [['auth_users', 'events', 'N'], ['shop_users', 'logs', '1']])
assert.ok(schemas.tables.every(table => table.comment !== 'wrong'))
console.log('PASS SQL qualified targets require the correct schema, ambiguous targets remain unresolved')

const server = createApi().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const post = (body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/v1/render`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const warning = await post({ sql: mismatch, format: 'json', notation: 'table' })
  assert.equal(warning.status, 200)
  assert.equal(warning.headers.get('X-Diagram-Warning-Count'), '1')
  assert.equal(parseConfigPatch(await warning.text())?.er?.edges.length, 0)

  const spec = (id: string) => ({
    type: 'er',
    nodes: [
      { id: 'u', type: 'erEntity', label: 'User' },
      { id, type: 'erDiamond', label: 'Ownership' },
      { id: 'o', type: 'erEntity', label: 'Order' },
    ],
    edges: [{ id: 'e_owns', source: 'u', target: id }, { id: 'out', source: id, target: 'o' }],
  })
  for (const id of ['dia_owns', 'owns', '自定义-关系:1']) {
    for (const notation of ['chen', 'entity', 'attribute', 'table']) {
      const response = await post({ ...spec(id), notation, format: 'svg' })
      const svg = await response.text()
      assert.equal(response.status, 200, `${notation} / ${id}: ${svg.slice(0, 160)}`)
      assert.ok(['User', 'Order', 'Ownership'].every(label => svg.includes(label)))
      assert.doesNotMatch(svg, /NaN|undefined/)
    }
  }
  const pair = spec('owns')
  pair.nodes.push({ id: 'dia_owns', type: 'erDiamond', label: 'Review' }, { id: 'idle', type: 'erEntity', label: 'Isolated' })
  pair.edges.push({ id: 'review_in', source: 'u', target: 'dia_owns' }, { id: 'review_out', source: 'dia_owns', target: 'o' })
  const response = await post({ ...pair, format: 'json' })
  const json = await response.text()
  assert.equal(response.status, 200, json.slice(0, 160))
  const roundTrip = parseConfigPatch(json)?.er
  assert.ok(roundTrip)
  assert.deepEqual(roundTrip.nodes.map(n => n.id), pair.nodes.map(n => n.id))
  assert.equal(roundTrip.edges.length, 2)
  assert.equal(measureErLayout(roundTrip).violations, 0)
  console.log('PASS HTTP SQL warnings and arbitrary diamond IDs in all four ER notations')
} finally {
  server.close()
}
