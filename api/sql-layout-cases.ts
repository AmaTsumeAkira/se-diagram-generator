import { readFileSync } from 'node:fs'
import zh from '../src/i18n/zh.ts'

type Link = [parent: number, child: number, field?: string, unique?: boolean]
type Family = '业务' | '树形' | '多路径' | '规模'
export interface SqlLayoutCase {
  id: string
  title: string
  family: Family
  sql: string
  tables: string[]
  endpoints: string[]
}

// The answer key comes from the schema definition, never from the parser or renderer.
export function schema(family: Family, id: string, title: string, names: string[] | number, links: Link[],
  options: { reverse?: boolean; sql?: string } = {}): SqlLayoutCase {
  const tables = typeof names === 'number' ? Array.from({ length: names }, (_, i) => 't' + i) : names
  const ddl = tables.map((table, i) => {
    const cols = ['id INTEGER PRIMARY KEY', 'name VARCHAR(80)']
    for (const [parent, child, field, unique] of links) {
      if (child === i) cols.push(`${field ?? tables[parent] + '_id'} INTEGER${unique ? ' UNIQUE' : ''} REFERENCES ${tables[parent]}(id)`)
    }
    return `CREATE TABLE ${table} (\n  ${cols.join(',\n  ')}\n);`
  })
  return {
    family, id, title, tables, sql: options.sql ?? (options.reverse ? ddl.reverse() : ddl).join('\n'),
    endpoints: links.map(([p, c, , unique]) => `ent_${tables[p]}>ent_${tables[c]}:1:${unique ? '1' : 'N'}`).sort(),
  }
}

const children = (n: number, parent: (i: number) => number): Link[] =>
  Array.from({ length: n }, (_, i) => [parent(i + 1), i + 1])
const star = (n: number) => children(n, () => 0)
const chain = (n: number) => children(n - 1, i => i - 1)
const binary = (n: number) => children(n - 1, i => Math.floor((i - 1) / 2))
const cycle = (n: number): Link[] => [...chain(n), [n - 1, 0]]
const grid = (n: number): Link[] => {
  const links: Link[] = []
  for (let i = 0; i < n * n; i++) {
    if (i % n) links.push([i - 1, i])
    if (i >= n) links.push([i - n, i])
  }
  return links
}
const shop = ['customers', 'addresses', 'orders', 'order_items', 'products', 'categories', 'payments', 'shipments']
const shopLinks: Link[] = [[0, 1], [0, 2], [1, 2], [2, 3], [4, 3], [5, 4], [2, 6], [2, 7]]
const staff = ['departments', 'positions', 'employees', 'salaries', 'tasks', 'messages', 'settings']
const staffLinks: Link[] = [[0, 2], [1, 2], [2, 2, 'manager_id'], [2, 3], [2, 4], [2, 5, 'sender_id'], [2, 5, 'recipient_id']]
const bipartite = (n: number) => Array.from({ length: n * n }, (_, i): Link => [Math.floor(i / n), n + i % n])
const erp = ['warehouses', 'suppliers', 'products', 'stock', 'customers', 'addresses',
  'orders', 'order_items', 'payments', 'shipments', 'returns', 'logs']
const erpLinks: Link[] = [[1, 2], [0, 3], [2, 3], [4, 5], [4, 6], [5, 6], [6, 7],
  [2, 7], [6, 8], [6, 9], [0, 9], [5, 9], [9, 10], [8, 10]]
const warehouse = readFileSync(new URL('../docs/fixtures/er-warehouse.sql', import.meta.url), 'utf8')
const statements = warehouse.split(';').map(s => s.trim()).filter(Boolean)
const ordered = (order: number[]) => order.map(i => statements[i] + ';').join('\n')

export const sqlLayoutCases: SqlLayoutCase[] = [
  schema('业务', 'example', '编辑器示例 SQL', ['users', 'orders'], [[0, 1]], { sql: zh.editor.sqlExample }),
  schema('业务', 'profile', '用户与唯一档案', ['users', 'profiles'], [[0, 1, 'user_id', true]]),
  schema('业务', 'implicit', '仅列名暗示关联', ['users', 'orders'], [], {
    sql: 'CREATE TABLE users (id INTEGER PRIMARY KEY);\nCREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER);',
  }),
  schema('业务', 'rbac', '角色权限与纯连接表', ['users', 'roles', 'user_role', 'permissions', 'role_permission'],
    [[0, 2], [1, 2], [1, 4], [3, 4]], { sql: `CREATE TABLE users (id INTEGER PRIMARY KEY);
CREATE TABLE roles (id INTEGER PRIMARY KEY);
CREATE TABLE permissions (id INTEGER PRIMARY KEY);
CREATE TABLE user_role (user_id INT REFERENCES users(id), role_id INT REFERENCES roles(id), PRIMARY KEY(user_id, role_id));
CREATE TABLE role_permission (role_id INT REFERENCES roles(id), permission_id INT REFERENCES permissions(id), PRIMARY KEY(role_id, permission_id));` }),
  schema('业务', 'staff', '员工管理 · 自引用与收发件人', staff, staffLinks, {
    sql: readFileSync(new URL('../docs/fixtures/er-routing-stress.sql', import.meta.url), 'utf8'),
  }),
  schema('业务', 'shop', '电商 · 订单地址与明细', shop, shopLinks),
  schema('业务', 'shop-reverse', '电商 · 建表顺序反转', shop, shopLinks, { reverse: true }),
  schema('业务', 'warehouse', '仓储 ERP · 订单、发货与退货', erp, erpLinks, { sql: warehouse }),
  schema('业务', 'warehouse-reverse', '仓储 ERP · 建表顺序反转', erp, erpLinks, {
    sql: ordered(statements.map((_, i) => i).reverse()),
  }),
  schema('业务', 'long', '长表名 · 跨机构核对', ['interregional_settlement_reconciliation_records',
    'international_transaction_verification_details', 'external_transaction_reconciliation_audit_events'], chain(3)),
  schema('业务', 'library', '图书馆 · 借阅与预约', ['books', 'authors', 'book_author', 'readers', 'loans', 'reservations', 'copies'],
    [[0, 2], [1, 2], [0, 6], [6, 4], [3, 4], [3, 5], [0, 5]]),
  schema('业务', 'single', '单表无关联', ['settings'], []),
  schema('树形', 'separate', '两个模块与两张独立表', 12,
    [[1, 0], [1, 2], [3, 5], [4, 5], [5, 6], [5, 7], [5, 8], [5, 9]]),
  schema('树形', 'chain6', '六表链', 6, chain(6)),
  ...[3, 6, 8, 12].map(n => schema('树形', 'star' + n, '中心表 · ' + n + ' 个分支', n + 1, star(n))),
  schema('树形', 'tree15', '四层二叉树', 15, binary(15)),
  schema('树形', 'double', '两个相连的中心表', 10, [...star(5), [5, 6], [5, 7], [5, 8], [5, 9]]),
  schema('多路径', 'self', '部门树 · 自引用', ['departments'], [[0, 0, 'parent_id']]),
  schema('多路径', 'parallel', '付款人与收款人', ['accounts', 'transfers'], [[0, 1, 'payer_id'], [0, 1, 'payee_id']]),
  schema('多路径', 'multi-role', '三种用户角色与自引用', ['users', 'tickets', 'comments'],
    [[0, 0, 'manager_id'], [0, 1, 'creator_id'], [0, 1, 'reviewer_id'], [0, 1, 'assignee_id'], [0, 2], [1, 2]]),
  ...[3, 6, 10].map(n => schema('多路径', 'cycle' + n, n + ' 表闭环', n, cycle(n))),
  schema('多路径', 'grid3', '3 × 3 网格', 9, grid(3)),
  schema('多路径', 'k33', '双侧各三表 · 全连接', 6, bipartite(3)),
  schema('多路径', 'k44', '双侧各四表 · 全连接', 8, bipartite(4)),
  ...[13, 20].map(n => schema('规模', 'star' + n, '中心表 · ' + n + ' 个分支', n + 1, star(n))),
  ...[25, 45, 46, 50, 100].map(n => schema('规模', 'chain' + n, n + ' 表链', n, chain(n))),
  ...[31, 63].map(n => schema('规模', 'tree' + n, n + ' 表二叉树', n, binary(n))),
  schema('规模', 'grid4', '4 × 4 网格', 16, grid(4)),
  schema('规模', 'grid5', '5 × 5 网格', 25, grid(5)),
]

// Independent experiment. Compare the same FK graph in different declaration
// orders. First repeat the control, then only choose tables whose parents exist.
export const orderCases = Array.from({ length: 10 }, (_, i) => {
  let state = i
  const order: number[] = []
  while (order.length < statements.length) {
    const ready = erp.map((_, j) => j).filter(j => !order.includes(j) &&
      erpLinks.every(([p, c]) => c !== j || order.includes(p)))
    if (!ready.length) throw new Error('No valid ERP declaration order')
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    order.push(ready[Math.floor(state / 2 ** 32 * ready.length)])
  }
  return schema('业务', 'order-' + i, i ? '先建父表 · 排列 ' + i : '原顺序复测',
    erp, erpLinks, { sql: i ? ordered(order) : warehouse })
})
