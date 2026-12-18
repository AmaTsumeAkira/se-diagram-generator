import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyInferredRelationships, inferRelationships } from '../src/utils/sqlInference.ts'
import { resolveRelationLabel } from '../src/utils/sqlNaming.ts'
import { deriveRelationships, parseSql, sqlToERConfig } from '../src/utils/sqlParser.ts'

const implicit = `
  CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
  CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER);
  CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER, product_id INTEGER, qty INTEGER);
  CREATE TABLE products (id INTEGER PRIMARY KEY, product_name TEXT);
`
const source = parseSql(implicit)
const original = structuredClone(source)
const suggestions = inferRelationships(source)
const ids = suggestions.map(r => r.id)
assert.deepEqual(suggestions.map(r => [r.parentTable, r.childTable, r.column, r.cardinality]), [
  ['users', 'orders', 'user_id', '1:N'],
  ['orders', 'order_items', 'order_id', '1:N'],
  ['products', 'order_items', 'product_id', '1:N'],
])
assert.ok(suggestions.every(r => r.confidence === 'high' && r.reason && r.reasonEn))
assert.equal(sqlToERConfig(source).relationships.length, 0, 'No inference by default')
assert.deepEqual(applyInferredRelationships(source, ['bogus']), source)
const partial = applyInferredRelationships(source, [ids[0], ids[0], 'bogus'])
const partialConfig = sqlToERConfig(partial)
assert.equal(partialConfig.relationships.length, 1)
assert.equal(partialConfig.nodes.find(n => n.id === 'ent_orders')!.fields!.find(f => f.name === 'user_id')!.fk, true)
assert.equal(inferRelationships(partial).length, 2)
const complete = applyInferredRelationships(partial, ids)
assert.deepEqual(deriveRelationships(complete.tables).map(r => r.label), suggestions.map(r => r.label))
assert.deepEqual(applyInferredRelationships(complete, ids), complete)
assert.deepEqual(source, original, 'Suggestion previews and acceptance preserve the parsed DDL')
console.log('PASS optional SQL links, partial approval, FK flags, no duplicate links or source mutation')

const aliases = parseSql(`
  CREATE TABLE sys_users (user_id BIGSERIAL PRIMARY KEY);
  CREATE TABLE categories (id INT PRIMARY KEY, parentId INT);
  CREATE TABLE shippingAddresses (id UUID PRIMARY KEY);
  CREATE TABLE 订单表 (编号 INTEGER PRIMARY KEY);
  CREATE TABLE refs (id INT PRIMARY KEY, userID BIGINT UNIQUE, category_id INTEGER,
    shipping_address_id UUID, 订单编号 INT, sys_user_id BIGINT);
`)
const inferred = inferRelationships(aliases)
assert.deepEqual(inferred.map(r => [r.column, r.parentTable, r.cardinality, r.confidence]), [
  ['parentId', 'categories', '1:N', 'medium'],
  ['userID', 'sys_users', '1:1', 'medium'],
  ['category_id', 'categories', '1:N', 'high'],
  ['shipping_address_id', 'shippingAddresses', '1:N', 'high'],
  ['订单编号', '订单表', '1:N', 'high'],
  ['sys_user_id', 'sys_users', '1:N', 'high'],
])
const bridge = parseSql(`
  CREATE TABLE users(id INT PRIMARY KEY); CREATE TABLE roles(id INT PRIMARY KEY);
  CREATE TABLE user_roles(user_id INT, role_id INT, PRIMARY KEY(user_id, role_id));
`)
const confirmed = applyInferredRelationships(bridge, inferRelationships(bridge).map(r => r.id))
assert.equal(sqlToERConfig(confirmed, { mergeManyToMany: false }).relationships.length, 2)
assert.equal(sqlToERConfig(confirmed).relationships[0].sourceCardinality, 'M')
const qualified = inferRelationships(parseSql(`
  CREATE TABLE users(id INT PRIMARY KEY);
  CREATE TABLE addresses(id INT PRIMARY KEY);
  CREATE TABLE orders(creator_user_id INT, reviewerUserId INT, billing_address_id INT,
    shipping_address_id INT, external_user_id INT);
`))
assert.deepEqual(qualified.map(r => [r.column, r.parentTable, r.confidence]), [
  ['creator_user_id', 'users', 'medium'], ['reviewerUserId', 'users', 'medium'],
  ['billing_address_id', 'addresses', 'medium'], ['shipping_address_id', 'addresses', 'medium'],
])
console.log('PASS prefixed, plural, camel-case, Chinese and self keys, unique links and M:N projection')

const users = 'CREATE TABLE users(id INT PRIMARY KEY);'
for (const sql of [
  users + 'CREATE TABLE c(user_id TEXT, valid INT, paid INT, id INT PRIMARY KEY);',
  users + 'CREATE TABLE c(user_id INT UNSIGNED);',
  users + 'CREATE TABLE c(user_id INT, user_type TEXT);',
  users + 'CREATE TABLE c(user_id INT REFERENCES users(id));',
  users + 'CREATE TABLE c(user_id INT REFERENCES absent(id));',
  users + 'CREATE TABLE c(user_id INT REFERENCES users(missing));',
  users + 'CREATE TABLE c(user_id INT, shop_id INT, FOREIGN KEY(user_id, shop_id) REFERENCES absent(u,s));',
  users + 'CREATE TABLE sys_users(id INT PRIMARY KEY); CREATE TABLE c(user_id INT);',
  users + 'CREATE TABLE employees(id INT PRIMARY KEY); CREATE TABLE messages(sender_id INT);',
  'CREATE TABLE users(id INT UNIQUE); CREATE TABLE c(user_id INT);',
  'CREATE TABLE users(id INT, org INT, PRIMARY KEY(id, org)); CREATE TABLE c(user_id INT);',
  'CREATE TABLE users(user_id INT PRIMARY KEY);',
]) {
  const parsed = parseSql(sql)
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(inferRelationships(parsed), [], sql)
}
assert.deepEqual(inferRelationships(parseSql(implicit + 'CREATE TABLE broken (')), [])
console.log('PASS ambiguous, polymorphic, missing, declared, incompatible and composite-key exclusions')

const warehouse = parseSql(readFileSync(new URL('../docs/fixtures/er-warehouse.sql', import.meta.url), 'utf8'))
const links = deriveRelationships(warehouse.tables)
assert.equal(links.length, 14)
const label = (a: string, b: string) => links.find(r => r.sourceTable === a && r.targetTable === b)?.label
assert.equal(label('customers', 'addresses'), '拥有')
assert.equal(label('customers', 'orders'), '提交')
assert.equal(label('orders', 'order_items'), '包含')
assert.equal(label('suppliers', 'products'), '供应')
assert.equal(label('warehouses', 'stock'), '存放')
assert.equal(resolveRelationLabel('客户编号', '客户表', undefined, '地址表'), '拥有')
assert.equal(resolveRelationLabel('customer_id', 'customers', undefined, 'misc'), '关联')
assert.equal(resolveRelationLabel('reviewer_id', 'users', undefined, 'orders'), '审核')
assert.equal(resolveRelationLabel('owner_id', 'users', undefined, 'addresses'), '拥有')
assert.equal(resolveRelationLabel('from_currency_id', 'currencies', undefined, 'rates'), '关联')
const messages = parseSql(`
  CREATE TABLE employees(id INT PRIMARY KEY, manager_id INT);
  CREATE TABLE messages(sender_id INT, recipient_id INT);
`)
const hints = inferRelationships(messages)
assert.deepEqual(hints.map(r => r.label), ['管理', '发送', '接收'])
const relationships = deriveRelationships(applyInferredRelationships(messages, hints.map(r => r.id)).tables)
assert.deepEqual(relationships.map(r => r.label), ['管理', '发送', '接收'])
assert.equal(relationships[0].sourceRole, '上级')
assert.equal(relationships[0].targetRole, '下属')
console.log('PASS contextual order, address, warehouse, shipment and distinct sender/recipient semantics')
