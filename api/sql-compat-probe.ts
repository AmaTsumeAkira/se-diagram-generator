import { parseSql, sqlToERConfig, type SqlParseResult } from '../src/utils/sqlParser.ts'

export interface SqlProbe {
  id: string
  dialect: string
  scope: 'core' | 'edge' | 'extra' | 'negative'
  sql: string
  expected: string
  actual: string
  pass: boolean
}

// The oracles are written independently of the parser. A star marks a primary-key
// column. References point child → parent, whereas the ER diagram reads parent → child.
type Reference = [child: string, columns: string, parent: string, key: string, cardinality: '1' | 'N']
type Fixture = Pick<SqlProbe, 'id' | 'dialect' | 'scope' | 'sql'> & {
  tables: string[]
  refs?: Reference[]
  comments?: string[]
  conceptual?: string[]
  diagnostic?: 'warn' | 'reject' | 'reject-or-skip'
}

const dialects = [
  ['mysql', 'MySQL', 'BIGINT UNSIGNED'],
  ['pg', 'PostgreSQL', 'BIGINT'],
  ['sqlite', 'SQLite', 'INTEGER'],
] as const

// Same six business structures, different physical DDL. Keep each dialect's
// denominator independent, and don't duplicate identical SQL as extra coverage.
function baseline([prefix, dialect, type]: typeof dialects[number]): Fixture[] {
  const customer = `CREATE TABLE customer(id ${type} PRIMARY KEY);`
  const group = `CREATE TABLE team(id ${type} PRIMARY KEY);`
  const profile = `CREATE TABLE profile(customer_id ${type} PRIMARY KEY, bio TEXT,
    FOREIGN KEY(customer_id) REFERENCES customer(id));`
  const join = `customer_id ${type}, team_id ${type}, PRIMARY KEY(customer_id,team_id),
    FOREIGN KEY(customer_id) REFERENCES customer(id), FOREIGN KEY(team_id) REFERENCES team(id)`
  const joins: Reference[] = [['membership', 'customer_id', 'customer', 'id', 'N'], ['membership', 'team_id', 'team', 'id', 'N']]
  const make = (id: string, sql: string, tables: string[], refs: Reference[], conceptual?: string[]): Fixture =>
    ({ id: prefix + '-' + id, dialect, scope: 'core', sql, tables, refs, conceptual })
  return [
    make('shared-pk', customer + profile, ['customer(id*)', 'profile(customer_id*,bio)'],
      [['profile', 'customer_id', 'customer', 'id', '1']]),
    make('self', `CREATE TABLE category(id ${type} PRIMARY KEY, parent_id ${type},
      FOREIGN KEY(parent_id) REFERENCES category(id) ON DELETE SET NULL);`,
      ['category(id*,parent_id)'], [['category', 'parent_id', 'category', 'id', 'N']]),
    make('two-roles', customer + `CREATE TABLE message(id ${type} PRIMARY KEY, sender ${type}, recipient ${type},
      FOREIGN KEY(sender) REFERENCES customer(id), FOREIGN KEY(recipient) REFERENCES customer(id));`,
      ['customer(id*)', 'message(id*,sender,recipient)'],
      [['message', 'sender', 'customer', 'id', 'N'], ['message', 'recipient', 'customer', 'id', 'N']]),
    make('composite', `CREATE TABLE sku(tenant ${type}, code VARCHAR(24), PRIMARY KEY(tenant,code));
      CREATE TABLE barcode(id ${type} PRIMARY KEY, org ${type}, sku_code VARCHAR(24), UNIQUE(sku_code,org),
        CONSTRAINT fk_sku FOREIGN KEY(org,sku_code) REFERENCES sku(tenant,code));`,
      ['sku(tenant*,code*)', 'barcode(id*,org,sku_code)'], [['barcode', 'org,sku_code', 'sku', 'tenant,code', '1']]),
    make('junction', customer + group + `CREATE TABLE membership(${join});`,
      ['customer(id*)', 'team(id*)', 'membership(customer_id*,team_id*)'], joins, ['customer M:N team']),
    make('payload', customer + group + `CREATE TABLE membership(fee DECIMAL(12,2), ${join});`,
      ['customer(id*)', 'team(id*)', 'membership(fee,customer_id*,team_id*)'], joins,
      ['customer 1:N membership', 'team 1:N membership']),
  ]
}

const parent = 'CREATE TABLE p(id INT PRIMARY KEY);'
const pair = parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT);'
const names = ['p(id*)', 'c(id*,pid)']
const oneMany: Reference[] = [['c', 'pid', 'p', 'id', 'N']]
const oneOne: Reference[] = [['c', 'pid', 'p', 'id', '1']]
const fixtures: Fixture[] = [
  ...dialects.flatMap(baseline),
  {
    id: 'mysql-comments', dialect: 'MySQL', scope: 'core',
    sql: "CREATE TABLE `客户` (`编号` INT PRIMARY KEY) ENGINE=InnoDB COMMENT='客户主表';" +
      "CREATE TABLE `订单` (id INT PRIMARY KEY, uid INT COMMENT '下单人', state ENUM('a,b','c)')," +
      " FOREIGN KEY(uid) REFERENCES `客户`(`编号`)) COMMENT='订单明细';",
    tables: ['客户(编号*)', '订单(id*,uid,state)'], refs: [['订单', 'uid', '客户', '编号', 'N']],
    comments: ['客户=客户主表', '订单=订单明细', '订单.uid=下单人'],
  },
  {
    id: 'mysql-alter', dialect: 'MySQL', scope: 'core',
    sql: pair + 'ALTER TABLE c ADD CONSTRAINT fk_parent FOREIGN KEY(pid) REFERENCES p(id) ON DELETE CASCADE;',
    tables: names, refs: oneMany,
  },
  {
    id: 'pg-only-comment', dialect: 'PostgreSQL', scope: 'core',
    sql: `CREATE TABLE shop.orders(id UUID PRIMARY KEY);
      CREATE TABLE shop.lines(id BIGINT PRIMARY KEY, oid UUID, created TIMESTAMP WITH TIME ZONE);
      ALTER TABLE ONLY shop.lines ADD CONSTRAINT fk_order FOREIGN KEY(oid) REFERENCES shop.orders(id);
      COMMENT ON TABLE shop.orders IS '订单';
      COMMENT ON COLUMN shop.lines.oid IS '订单号';`,
    tables: ['orders(id*)', 'lines(id*,oid,created)'], refs: [['lines', 'oid', 'orders', 'id', 'N']],
    comments: ['orders=订单', 'lines.oid=订单号'],
  },
  {
    id: 'pg-cross-schema', dialect: 'PostgreSQL', scope: 'core',
    sql: `CREATE TABLE shop.users(id BIGINT PRIMARY KEY);
      CREATE TABLE auth.users(id BIGINT PRIMARY KEY);
      CREATE TABLE audit.events(uid BIGINT REFERENCES auth.users(id));`,
    tables: ['shop_users(id*)', 'auth_users(id*)', 'events(uid)'], refs: [['events', 'uid', 'auth_users', 'id', 'N']],
  },
  {
    id: 'sqlite-without-rowid', dialect: 'SQLite', scope: 'core',
    sql: `PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS [order head]([key] TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE detail(oid TEXT NOT NULL REFERENCES [order head]([key]), n INTEGER, PRIMARY KEY(oid,n)) WITHOUT ROWID;`,
    tables: ['order head(key*)', 'detail(oid*,n*)'], refs: [['detail', 'oid', 'order head', 'key', 'N']],
  },
  {
    id: 'sqlite-strict', dialect: 'SQLite', scope: 'core',
    sql: `CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT DEFAULT 'a,b)' CHECK(length(body)>0)) STRICT;
      CREATE TABLE revision(id INTEGER PRIMARY KEY, note_id INTEGER REFERENCES notes(id) ON DELETE CASCADE) STRICT;`,
    tables: ['notes(id*,body)', 'revision(id*,note_id)'], refs: [['revision', 'note_id', 'notes', 'id', 'N']],
  },
  {
    id: 'mysql-fk-index', dialect: 'MySQL', scope: 'edge',
    sql: parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT, FOREIGN KEY ix_parent(pid) REFERENCES p(id));',
    tables: names, refs: oneMany,
  },
  {
    id: 'mysql-multi-alter', dialect: 'MySQL', scope: 'edge',
    sql: parent + `CREATE TABLE moves(debit INT, credit INT);
      ALTER TABLE moves ADD CONSTRAINT fk_d FOREIGN KEY(debit) REFERENCES p(id),
                        ADD CONSTRAINT fk_c FOREIGN KEY(credit) REFERENCES p(id);`,
    tables: ['p(id*)', 'moves(debit,credit)'], refs: [['moves', 'debit', 'p', 'id', 'N'], ['moves', 'credit', 'p', 'id', 'N']],
  },
  {
    id: 'mysql-alter-unique', dialect: 'MySQL', scope: 'edge',
    sql: pair + 'ALTER TABLE c ADD UNIQUE KEY ux_pid(pid); ALTER TABLE c ADD FOREIGN KEY(pid) REFERENCES p(id);',
    tables: names, refs: oneOne,
  },
  {
    id: 'mysql-prefixed-name', dialect: 'MySQL', scope: 'edge',
    sql: 'CREATE TABLE `sales`.`p` (id INT PRIMARY KEY); CREATE TABLE `sales`.`c`' +
      ' (id INT PRIMARY KEY, pid INT, UNIQUE KEY ux_pid(pid), FOREIGN KEY(pid) REFERENCES `sales`.`p`(id));',
    tables: names, refs: oneOne,
  },
  {
    id: 'pg-implicit-pk', dialect: 'PostgreSQL', scope: 'edge',
    sql: parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT REFERENCES p ON DELETE CASCADE);',
    tables: names, refs: oneMany,
  },
  {
    id: 'pg-unlogged', dialect: 'PostgreSQL', scope: 'edge',
    sql: parent + 'CREATE UNLOGGED TABLE c(id INT PRIMARY KEY, pid INT REFERENCES p(id));',
    tables: names, refs: oneMany,
  },
  {
    id: 'pg-dump-alter-keys', dialect: 'PostgreSQL', scope: 'edge',
    sql: `CREATE TABLE public.p(id BIGINT NOT NULL);
      CREATE TABLE public.c(id BIGINT NOT NULL, pid BIGINT);
      ALTER TABLE ONLY public.p ADD CONSTRAINT pk_p PRIMARY KEY(id);
      ALTER TABLE ONLY public.c ADD CONSTRAINT pk_c PRIMARY KEY(id);
      ALTER TABLE ONLY public.c ADD CONSTRAINT uq_pid UNIQUE(pid);
      ALTER TABLE ONLY public.c ADD CONSTRAINT fk_c FOREIGN KEY(pid) REFERENCES public.p(id);`,
    tables: names, refs: oneOne,
  },
  {
    id: 'pg-partial-unique', dialect: 'PostgreSQL', scope: 'edge',
    sql: parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT REFERENCES p(id));' +
      'CREATE UNIQUE INDEX ux_active ON c(pid) WHERE id > 0;',
    tables: names, refs: oneMany,
  },
  {
    id: 'sqlite-implicit-pk', dialect: 'SQLite', scope: 'edge',
    sql: parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT, FOREIGN KEY(pid) REFERENCES p);',
    tables: names, refs: oneMany,
  },
  {
    id: 'sqlite-unique-index', dialect: 'SQLite', scope: 'edge',
    sql: parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT REFERENCES p(id)); CREATE UNIQUE INDEX ux_pid ON c(pid);',
    tables: names, refs: oneOne,
  },
  {
    id: 'sqlite-quoted-dot', dialect: 'SQLite', scope: 'edge',
    sql: 'CREATE TABLE "log.entry"(id INTEGER PRIMARY KEY); CREATE TABLE event(lid INTEGER REFERENCES "log.entry"(id));',
    tables: ['log.entry(id*)', 'event(lid)'], refs: [['event', 'lid', 'log.entry', 'id', 'N']],
  },
  {
    id: 'sqlite-deferred', dialect: 'SQLite', scope: 'edge',
    sql: 'CREATE TABLE c(id INT PRIMARY KEY, pid INT REFERENCES p(id) DEFERRABLE INITIALLY DEFERRED);' + parent,
    tables: names, refs: oneMany,
  },
  {
    id: 'mysql-no-fk', dialect: 'MySQL', scope: 'negative',
    sql: 'CREATE TABLE users(id INT PRIMARY KEY); CREATE TABLE orders(id INT PRIMARY KEY, user_id INT, KEY ix(user_id));',
    tables: ['users(id*)', 'orders(id*,user_id)'],
  },
  {
    id: 'pg-hidden', dialect: 'PostgreSQL', scope: 'negative',
    sql: `/* CREATE TABLE ghost(id INT); */
      SELECT $$CREATE TABLE ghost2(id INT);$$;
      CREATE TABLE real_log(id INT, txt TEXT DEFAULT 'REFERENCES ghost(id)');`,
    tables: ['real_log(id,txt)'],
  },
  {
    id: 'sqlite-missing-parent', dialect: 'SQLite', scope: 'negative',
    sql: 'CREATE TABLE c(id INT PRIMARY KEY, pid INT REFERENCES absent(id));',
    tables: ['c(id*,pid)'], diagnostic: 'warn',
  },
  {
    id: 'pg-broken-column', dialect: 'PostgreSQL', scope: 'negative',
    sql: parent + 'CREATE TABLE c(id INT PRIMARY KEY, pid INT REFERENCES p(missing));',
    tables: names, diagnostic: 'reject-or-skip',
  },
  {
    id: 'mysql-unclosed', dialect: 'MySQL', scope: 'negative',
    sql: 'CREATE TABLE broken(id BIGINT, total DECIMAL(8,2);', tables: [], diagnostic: 'reject',
  },
  {
    id: 'sqlite-no-ddl', dialect: 'SQLite', scope: 'negative',
    sql: "SELECT 'CREATE TABLE fake(x INT);';", tables: [], diagnostic: 'reject',
  },
  {
    id: 'sqlserver-check', dialect: 'SQL Server', scope: 'extra',
    sql: `CREATE TABLE [dbo].[p]([id] INT PRIMARY KEY);
      CREATE TABLE [dbo].[c]([id] INT PRIMARY KEY, [pid] INT);
      ALTER TABLE [dbo].[c] WITH CHECK ADD CONSTRAINT [FK_parent] FOREIGN KEY([pid]) REFERENCES [dbo].[p]([id]);`,
    tables: names, refs: oneMany,
  },
  {
    id: 'oracle-number', dialect: 'Oracle', scope: 'extra',
    sql: `CREATE TABLE p(id NUMBER(12) PRIMARY KEY);
      CREATE TABLE c(id NUMBER(12) PRIMARY KEY, pid NUMBER(12), CONSTRAINT fk_p FOREIGN KEY(pid) REFERENCES p(id));`,
    tables: names, refs: oneMany,
  },
]

// Read the actual half-edges, including parallel links. Checking the parser's FK
// count alone would miss reversed endpoints, wrong 1:1 labels and missing diamonds.
function renderedLinks(parsed: SqlParseResult, mergeManyToMany: boolean): string[] {
  const { nodes, edges } = sqlToERConfig(parsed, { mergeManyToMany })
  const names = new Map(parsed.tables.map(t => [t.label, t.name]))
  const entities = new Map(nodes.filter(n => n.type === 'erEntity').map(n => [n.id, names.get(n.label)]))
  const diamonds = nodes.filter(n => n.type === 'erDiamond')
  if (edges.length !== 2 * diamonds.length || (!mergeManyToMany && entities.size !== parsed.tables.length))
    return ['节点或边数量异常']
  return diamonds.map(d => {
    const left = edges.find(e => e.target === d.id)
    const right = edges.find(e => e.source === d.id)
    if (!left || !right) return '菱形缺失端点'
    return `${entities.get(left.source)} ${left.sourceCard}:${right.targetCard} ${entities.get(right.target)}`
  })
}

function run(f: Fixture): SqlProbe {
  const { id, dialect, scope, sql, refs = [] } = f
  const list = (values: string[]) => [...values].sort().join('、') || '无'
  const expected: string[] = []
  const actual: string[] = []
  function compare(label: string, want: string[], got: string[]) {
    expected.push(label + ' ' + list(want))
    actual.push(label + ' ' + list(got))
  }
  try {
    const parsed = parseSql(sql)
    if (f.diagnostic === 'reject') {
      expected.push('拒绝无效输入')
      actual.push(parsed.errors.length ? '拒绝无效输入' : '未拒绝输入')
    } else if (f.diagnostic === 'reject-or-skip') {
      const links = renderedLinks(parsed, false)
      const safe = parsed.errors.length > 0 || (parsed.warnings.length > 0 && !links.length)
      return { id, dialect, scope, sql, expected: '拒绝或警告并跳过无效外键', pass: safe,
        actual: parsed.errors.length ? '拒绝无效输入' : [
          parsed.warnings.length ? '有警告' : '无警告', '关系 ' + list(links),
        ].join(' · ') }
    } else {
      compare('表', f.tables, parsed.tables.map(t =>
        t.name + '(' + t.columns.map(c => c.name + (c.isPrimaryKey ? '*' : '')).join(',') + ')'))
      compare('外键', refs.map(([c, col, p, key]) => `${c}(${col})→${p}(${key})`), parsed.tables.flatMap(t =>
        t.foreignKeys.filter(fk => !fk.unresolved).map(fk => `${t.name}(${fk.column})→${fk.refTable}(${fk.refColumn})`)))
      compare('关系', refs.map(([c, , p, , card]) => `${p} 1:${card} ${c}`), renderedLinks(parsed, false))
      if (f.conceptual) compare('合并后', f.conceptual, renderedLinks(parsed, true))
      if (f.comments) compare('注释', f.comments, parsed.tables.flatMap(t => [
        ...(t.comment ? [t.name + '=' + t.comment] : []),
        ...t.columns.filter(c => c.comment).map(c => `${t.name}.${c.name}=${c.comment}`),
      ]))
      if (f.diagnostic === 'warn') expected.push('有警告')
      if (parsed.warnings.length) actual.push('有警告')
      if (parsed.errors.length) actual.push('报错 ' + parsed.errors.join('、'))
    }
  } catch (e) {
    actual.push('异常 ' + String(e))
  }
  const want = expected.join(' · '), got = actual.join(' · ')
  return { id, dialect, scope, sql, expected: want, actual: got, pass: want === got }
}

/** Local parser only. No database, network, AI model or global state is required. */
export function runSqlProbes(): SqlProbe[] {
  return fixtures.map(run)
}
