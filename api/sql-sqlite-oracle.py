"""Compare SQLite metadata with the app's SQL parser and unmerged ER relationships.

Run with python3 api/sql-sqlite-oracle.py. Requires SQLite 3.37+ (STRICT tables)
and the project's installed Node dependencies. Each fixture runs in a fresh
in-memory database. Only the DDL literals in this script are executed.

This is a diagnostic report. Differences are reported in sqlite.json, not used
as an exit code. A broken fixture or unavailable test engine fails the run.
"""

import json
import sqlite3
import subprocess
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / '.tmp-sql-audit' / 'sqlite.json'
P = 'CREATE TABLE parent(id INTEGER PRIMARY KEY);'
C = 'CREATE TABLE child(id INTEGER PRIMARY KEY, %s);'
D = 'CREATE TABLE parent(a INTEGER NOT NULL, b INTEGER NOT NULL, PRIMARY KEY(a,b)) WITHOUT ROWID;'
cases = []


def add(name, *ddl, group='ordinary'):
    if not all(stmt.startswith(('CREATE TABLE ', 'CREATE UNIQUE INDEX ')) for stmt in ddl):
        raise ValueError(f'Unexpected fixture statement in {name}')
    cases.append(dict(id=name, group=group, statements=ddl, sql='\n'.join(ddl)))


def edge(name, *ddl):
    add(name, *ddl, group='corner')


# Test ordinary cases separately from targeted dialect corners, with one schema per case.
add('no-fk-convention', P, C % 'parent_id INTEGER')
add('inline-fk', P, C % 'pid INTEGER REFERENCES parent(id)')
add('unique-inline', P, C % 'pid INTEGER UNIQUE NOT NULL REFERENCES parent(id)')
add('primary-fk', P, 'CREATE TABLE child(id INTEGER PRIMARY KEY REFERENCES parent(id));')
add('unique-table', P, C % 'pid INTEGER, UNIQUE(pid), FOREIGN KEY(pid) REFERENCES parent(id)')
add('unique-superset', P, C % 'pid INTEGER REFERENCES parent(id), code TEXT, UNIQUE(pid,code)')
add('deferred-named', P, C % 'pid INTEGER, CONSTRAINT fk FOREIGN KEY(pid) REFERENCES parent(id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED')
add('later-parent', C % 'pid INTEGER REFERENCES parent(id)', P)
add('self-parent',
    'CREATE TABLE category(id INTEGER PRIMARY KEY,parent_id INTEGER REFERENCES category(id));')
add('two-roles', P, C % 'sender_id INTEGER REFERENCES parent(id), receiver_id INTEGER REFERENCES parent(id)')
add('bridge', P, 'CREATE TABLE books(id INTEGER PRIMARY KEY);',
    'CREATE TABLE reading(pid INTEGER REFERENCES parent(id), book INTEGER REFERENCES books(id), PRIMARY KEY(pid,book));')
add('composite-fk', D, C % 'x INT,y INT, FOREIGN KEY(x,y) REFERENCES parent(a,b)')
add('composite-unique', D, C % 'x INT,y INT, UNIQUE(y,x), FOREIGN KEY(x,y) REFERENCES parent(a,b)')
add('named-composite', D, C % 'x INT,y INT,CONSTRAINT uq UNIQUE(x,y), CONSTRAINT fk FOREIGN KEY(x,y) REFERENCES parent(a,b)')
add('quoted-chinese',
    'CREATE TABLE "商品表"("编号" INTEGER PRIMARY KEY);',
    'CREATE TABLE "商品 明细"("序号" INTEGER PRIMARY KEY, "商品 编号" INTEGER REFERENCES "商品表"("编号"));')
add('reserved-names',
    'CREATE TABLE [select] ([order] INTEGER PRIMARY KEY);',
    'CREATE TABLE [table] (id INT PRIMARY KEY, [group] INT REFERENCES [select]([order]));')
add('if-not-exists', P, 'CREATE TABLE IF NOT EXISTS child(id INTEGER PRIMARY KEY,pid INT REFERENCES parent(id));')
add('generated-stored', P, C % 'name TEXT, value TEXT GENERATED ALWAYS AS (lower(name) || char(44)) STORED, pid INT REFERENCES parent(id)')
add('strict', P, 'CREATE TABLE child(id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parent(id), memo TEXT) STRICT;')
add('literal-check', P, C % "memo TEXT DEFAULT 'PRIMARY KEY, REFERENCES parent(id) --', CONSTRAINT ch CHECK(length(memo) BETWEEN 1 AND 100)")
add('cyclic-pair',
    'CREATE TABLE a(id INT PRIMARY KEY, owner INT REFERENCES b(id));',
    'CREATE TABLE b(id INT PRIMARY KEY, last INT REFERENCES a(id));')
add('business-order',
    'CREATE TABLE customers(id INTEGER PRIMARY KEY,name TEXT NOT NULL);',
    'CREATE TABLE products(sku TEXT PRIMARY KEY,price NUMERIC(12,2));',
    'CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INT REFERENCES customers(id));',
    'CREATE TABLE items(order_id INT REFERENCES orders(id), sku TEXT REFERENCES products(sku), qty INT CHECK(qty>0), PRIMARY KEY(order_id,sku));')

# Dialect and constraint edge cases. These are deliberately overrepresented.
edge('implicit-parent-pk-inline', P, C % 'pid INT REFERENCES parent')
edge('implicit-parent-pk-table', P, C % 'pid INT, FOREIGN KEY(pid) REFERENCES parent')
edge('implicit-parent-pk-composite', D, C % 'x INT, y INT, FOREIGN KEY(x,y) REFERENCES parent')
edge('typeless-field', P, C % 'pid INT REFERENCES parent(id), payload')
edge('typeless-fk', P, C % 'pid REFERENCES parent(id)')
edge('pk-collate-desc', 'CREATE TABLE parent(id INTEGER, PRIMARY KEY(id DESC));', C % 'pid INT REFERENCES parent(id)')
edge('unique-desc', P, C % 'pid INT REFERENCES parent(id), UNIQUE(pid DESC)')
edge('unique-subset', D, C % 'x INT UNIQUE, y INT, FOREIGN KEY (x,y) REFERENCES parent(a,b)')
edge('named-unique-collate', P, C % 'pid INT REFERENCES parent(id), CONSTRAINT uq UNIQUE(pid COLLATE BINARY)')
edge('mixed-case-key', P, C % 'Owner INT UNIQUE, FOREIGN KEY(owner) REFERENCES Parent(ID)')
edge('mixed-case-primary', 'CREATE TABLE parent(Id INTEGER, PRIMARY KEY(ID));', C % 'pid INT REFERENCES parent(Id)')
edge('double-quote-identifier', 'CREATE TABLE "foo""bar"(id INTEGER PRIMARY KEY);',
     'CREATE TABLE child(pid INT REFERENCES "foo""bar"(id));')
edge('quoted-dot', 'CREATE TABLE "p.main"(id INT PRIMARY KEY);', C % 'pid INT REFERENCES "p.main"(id)')
edge('quoted-comma', P, C % '"p,id" INT UNIQUE REFERENCES parent(id)')
edge('inline-double-reference', P, 'CREATE TABLE reference_table(id INT PRIMARY KEY);', C % 'pid INT REFERENCES parent(id) REFERENCES reference_table(id)')
edge('same-key-distinct-target-fields', 'CREATE TABLE parent(id INTEGER PRIMARY KEY, other INT UNIQUE);', C % 'pid INT, FOREIGN KEY(pid) REFERENCES parent(id),FOREIGN KEY(pid) REFERENCES parent(other)')
edge('check-constraint-keyword', P, C % 'pid INT REFERENCES parent(id), status TEXT CHECK(status IN (\'UNIQUE\', \'PK\', \'REF\'))')
edge('quoted-foreign-field', P, C % '"foreign" INT REFERENCES parent(id)')
edge('generated-virtual', P, C % 'base INT NOT NULL, pid INT GENERATED ALWAYS AS (base + 1) VIRTUAL REFERENCES parent(id)')
edge('repeat-idempotent', P, 'CREATE TABLE IF NOT EXISTS parent(id INTEGER PRIMARY KEY);', C % 'pid INT REFERENCES parent(id)')
edge('quoted-brackets', 'CREATE TABLE "p[0]"(id INTEGER PRIMARY KEY);', C % 'pid INT REFERENCES "p[0]"(id)')
edge('comment-in-fk', P, C % 'pid INT, FOREIGN /* name */ KEY(pid) REFERENCES /* ref */ parent(id)')
edge('unique-index', P, C % 'pid INT REFERENCES parent(id)',
     'CREATE UNIQUE INDEX child_pid ON child(pid);')
edge('partial-unique-index', P, C % 'pid INT REFERENCES parent(id), active INTEGER NOT NULL',
     'CREATE UNIQUE INDEX active_pid ON child(pid) WHERE active = 1;')
edge('composite-unique-index', D, C % 'x INT, y INT, FOREIGN KEY(x,y) REFERENCES parent(a,b)',
     'CREATE UNIQUE INDEX child_pair ON child(y,x);')
edge('multiple-unique-indexes', P, 'CREATE TABLE store(id INTEGER PRIMARY KEY);',
     C % 'pid INT REFERENCES parent(id), store_id INT REFERENCES store(id), code TEXT',
     'CREATE UNIQUE INDEX child_code ON child(code);',
     'CREATE UNIQUE INDEX child_pid ON child(pid);')

# SQLite identifiers are case insensitive for ASCII letters.
LOWER = str.maketrans('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')


def lower(value):
    return value.translate(LOWER)


def sqlite_model(statements):
    with closing(sqlite3.connect(':memory:')) as db:
        db.execute('PRAGMA foreign_keys=ON')
        for stmt in statements:
            db.execute(stmt)
        if list(db.execute('PRAGMA foreign_key_check')):
            raise ValueError('Fixture with invalid foreign keys')

        tables = sorted(row[0] for row in db.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'"
        ))
        fields, primary, keys = {}, {}, {}
        for name in tables:
            columns = list(db.execute(
                'SELECT name,pk FROM pragma_table_xinfo(?) ORDER BY cid', (name,)
            ))
            fields[name] = [col for col, _ in columns]
            primary[name] = [col for col, rank in sorted(columns, key=lambda c: c[1]) if rank]
            # INTEGER PRIMARY KEY can alias rowid with no separate index.
            keys[name] = [primary[name]] if primary[name] else []
            for ix, in db.execute(
                'SELECT name FROM pragma_index_list(?) WHERE "unique" AND NOT partial', (name,)
            ):
                key = [col for col, in db.execute(
                    'SELECT name FROM pragma_index_info(?) ORDER BY seqno', (ix,)
                )]
                if key and None not in key:
                    keys[name].append(key)

        fks, cards = [], []
        for child in tables:
            groups = defaultdict(list)
            for fid, parent, col, target in db.execute(
                'SELECT id,"table","from","to" FROM pragma_foreign_key_list(?) ORDER BY id,seq', (child,)
            ):
                groups[fid].append((parent, col, target))

            # Group by constraint, not by table pair. Separate roles may share both tables.
            for rows in groups.values():
                parent = next(t for t in tables if lower(t) == lower(rows[0][0]))
                cols = [lower(row[1]) for row in rows]
                # REFERENCES parent without a column list uses the parent's complete PK.
                targets = [lower(row[2] if row[2] is not None else primary[parent][i])
                           for i, row in enumerate(rows)]
                # For these fixtures a global unique key on any subset bounds
                # the number of matching child rows for a parent to one.
                unique = any(set(map(lower, key)).issubset(cols) for key in keys[child])
                fks.append([child, cols, parent, targets])
                cards.append([parent, child, '1', '1' if unique else 'N'])

        return dict(tables=tables, fields=fields, primary=primary,
                    foreign=sorted(fks), cardinalities=sorted(cards))


NODE = """
import fs from 'node:fs'
import {parseSql, sqlToERConfig} from './src/utils/sqlParser.ts'
const results = JSON.parse(fs.readFileSync(0, 'utf8')).map(sql => {
  const parsed = parseSql(sql)
  const {nodes, relationships} = sqlToERConfig(parsed, {mergeManyToMany: false})
  return {parsed, relationships, entities: nodes.filter(n => n.type === 'erEntity')}
})
console.log(JSON.stringify(results))
"""


def fk_columns(value, fields):
    # The application serializes composite keys as a comma-delimited string.
    # A declared field named "p,id" is a single column. Consult the parser's
    # own field list before interpreting a comma as a separator.
    if lower(value) in map(lower, fields):
        return [lower(value)]
    return [lower(part.strip()) for part in value.split(',')]


def app_model(data):
    tables = data['parsed']['tables']
    fields = {t['name']: [c['name'] for c in t['columns']] for t in tables}
    foreign = []
    for t in tables:
        child = t['name']
        for fk in t['foreignKeys']:
            parent = fk['refTable']
            local = fk_columns(fk['column'], fields[child])
            target = fk_columns(fk['refColumn'], fields.get(parent, []))
            foreign.append([child, local, parent, target])

    cards = sorted([r['sourceTable'], r['targetTable'], r['sourceCardinality'], r['targetCardinality']]
                   for r in data['relationships'])
    # sqlToERConfig preserves physical table order with mergeManyToMany disabled.
    flags = {t['name']: [[f['name'], bool(f.get('pk')), bool(f.get('fk'))] for f in e.get('fields', [])]
             for t, e in zip(tables, data['entities'])}
    return dict(tables=sorted(t['name'] for t in tables), fields=fields,
                primary={t['name']: t['primaryKeys'] for t in tables},
                foreign=sorted(foreign), cardinalities=cards, fieldFlags=flags)


def sqlite_field_flags(model):
    foreign = defaultdict(set)
    for child, local, _, _ in model['foreign']:
        foreign[child].update(local)
    flags = {}
    for table, fields in model['fields'].items():
        pk = set(map(lower, model['primary'][table]))
        flags[table] = [[f, lower(f) in pk, lower(f) in foreign[table]] for f in fields]
    return flags


def compare(case, data):
    expected = sqlite_model(case['statements'])
    expected['fieldFlags'] = sqlite_field_flags(expected)
    found = app_model(data)
    diff = [key for key in expected if expected[key] != found[key]]
    diag = data['parsed']
    diff.extend(key for key in ('errors', 'warnings') if diag[key])
    return {**case, 'expected': expected, 'found': found, 'differences': diff,
            'pass': not diff, 'warnings': diag['warnings'], 'errors': diag['errors']}


def run():
    if sqlite3.sqlite_version_info < (3, 37):
        raise RuntimeError('SQLite 3.37 or newer required for STRICT fixtures')
    parsed = json.loads(subprocess.check_output(
        ['node', '--import', 'tsx', '--input-type=module', '-e', NODE],
        input=json.dumps([case['sql'] for case in cases]), text=True, cwd=ROOT
    ))
    if len(parsed) != len(cases):
        raise RuntimeError('Missing parser results')
    results = [compare(case, data) for case, data in zip(cases, parsed)]

    stats = {}
    for group in ('ordinary', 'corner'):
        sub = [r for r in results if r['group'] == group]
        fail = [r for r in sub if not r['pass']]
        stats[group] = {
            'total': len(sub), 'passed': len(sub) - len(fail),
            'silentDiffs': sum(not r['errors'] and not r['warnings'] for r in fail),
            'fieldDifferences': dict(Counter(k for r in fail for k in r['differences'])),
        }
        print(group, stats[group])
        for r in fail:
            print('  ', r['id'], ','.join(r['differences']))
    final = {'sqlite': sqlite3.sqlite_version,
             'node': subprocess.check_output(['node', '-v'], text=True).strip(),
             'stats': stats, 'results': results}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(final, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'Saved {len(results)} schema comparisons in {OUT}')


if __name__ == '__main__':
    run()
