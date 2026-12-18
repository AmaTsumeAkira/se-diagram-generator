// 按声明顺序读作「被引用表 + 关系动词 + 外键所在表」。
// 同一对表的多条外键保留各自角色。预期由业务语义给出，不从命名词表生成。
export const relationCases: { domain: string; sql: string; expected: [string, string, string][] }[] = [
  {
    domain: '电商 · 购买者与明细',
    sql: `CREATE TABLE users(id BIGINT PRIMARY KEY);
      CREATE TABLE orders(id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id));
      CREATE TABLE order_items(id BIGINT PRIMARY KEY, order_id BIGINT NOT NULL REFERENCES orders(id));`,
    expected: [['users', '下单', 'orders'], ['orders', '包含', 'order_items']],
  },
  {
    domain: '电商 · 操作人优先于表对',
    sql: `CREATE TABLE sys_users(id BIGINT PRIMARY KEY);
      CREATE TABLE shop_orders(id BIGINT PRIMARY KEY,
        creator_user_id BIGINT REFERENCES sys_users(id), reviewerUserId BIGINT REFERENCES sys_users(id));`,
    expected: [['sys_users', '创建', 'shop_orders'], ['sys_users', '审核', 'shop_orders']],
  },
  {
    domain: '教务 · 前缀与驼峰',
    sql: `CREATE TABLE edu_teachers(id INT PRIMARY KEY);
      CREATE TABLE eduCourses(id INT PRIMARY KEY, teacherId INT REFERENCES edu_teachers(id));`,
    expected: [['edu_teachers', '教授', 'eduCourses']],
  },
  {
    domain: '教务 · SQLite 中文标识符',
    sql: `CREATE TABLE [学生表]([学号] INTEGER PRIMARY KEY);
      CREATE TABLE [成绩表](id INTEGER PRIMARY KEY, [学号] INTEGER REFERENCES [学生表]([学号]), 分数 REAL);`,
    expected: [['学生表', '取得', '成绩表']],
  },
  {
    domain: '医疗 · PostgreSQL 表注释',
    sql: `CREATE TABLE his.m01(id BIGINT PRIMARY KEY);
      CREATE TABLE his.d92(id BIGINT PRIMARY KEY, ref_id BIGINT REFERENCES his.m01(id));
      COMMENT ON TABLE his.m01 IS '医生信息表';
      COMMENT ON TABLE his.d92 IS '处方表';`,
    expected: [['m01', '开具', 'd92']],
  },
  {
    domain: '酒店 · 客房归属',
    sql: `CREATE TABLE hotels(id INTEGER PRIMARY KEY);
      CREATE TABLE rooms(id INTEGER PRIMARY KEY, hotel_id INTEGER REFERENCES hotels(id), room_no TEXT);`,
    expected: [['hotels', '拥有', 'rooms']],
  },
  {
    domain: '图书馆 · 借阅记录',
    sql: `CREATE TABLE readers(id INTEGER PRIMARY KEY);
      CREATE TABLE borrow_records(id INTEGER PRIMARY KEY, reader_id INTEGER REFERENCES readers(id), borrowed_at TEXT);`,
    expected: [['readers', '办理', 'borrow_records']],
  },
  {
    domain: '财务 · 付款方与收款方',
    sql: `CREATE TABLE accounts(id BIGINT PRIMARY KEY);
      CREATE TABLE payments(id BIGINT PRIMARY KEY, payer_id BIGINT REFERENCES accounts(id),
        payee_id BIGINT REFERENCES accounts(id), amount DECIMAL(12,2));`,
    expected: [['accounts', '支付', 'payments'], ['accounts', '收取', 'payments']],
  },
  {
    domain: '物流 · MySQL 表注释与表级外键',
    sql: `CREATE TABLE w01(id INT PRIMARY KEY) COMMENT='仓库表';
      CREATE TABLE s02(id INT PRIMARY KEY, w_id INT, FOREIGN KEY(w_id) REFERENCES w01(id)) COMMENT='发货单表';`,
    expected: [['w01', '发出', 's02']],
  },
  {
    domain: '社交 · 私信收发',
    sql: `CREATE TABLE users(id BIGINT PRIMARY KEY);
      CREATE TABLE messages(id BIGINT PRIMARY KEY, sender_id BIGINT REFERENCES users(id),
        recipient_id BIGINT REFERENCES users(id), body TEXT);`,
    expected: [['users', '发送', 'messages'], ['users', '接收', 'messages']],
  },
  {
    domain: '社区 · 发帖',
    sql: `CREATE TABLE users(id INTEGER PRIMARY KEY);
      CREATE TABLE posts(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), content TEXT);`,
    expected: [['users', '发布', 'posts']],
  },
  {
    domain: '生产 · 工厂与生产线',
    sql: `CREATE TABLE factories(id INT PRIMARY KEY);
      CREATE TABLE production_lines(id INT PRIMARY KEY, factory_id INT REFERENCES factories(id));`,
    expected: [['factories', '拥有', 'production_lines']],
  },
  {
    domain: 'OA · 申请人与审批人',
    sql: `CREATE TABLE employees(id INT PRIMARY KEY);
      CREATE TABLE leave_requests(id INT PRIMARY KEY, applicant_id INT REFERENCES employees(id),
        approved_by INT REFERENCES employees(id));`,
    expected: [['employees', '申请', 'leave_requests'], ['employees', '审批', 'leave_requests']],
  },
  {
    domain: 'OA · PostgreSQL 列注释区分同一对表的角色',
    sql: `CREATE TABLE staff(id BIGINT PRIMARY KEY);
      CREATE TABLE forms(id BIGINT PRIMARY KEY, u1 BIGINT REFERENCES staff(id), u2 BIGINT REFERENCES staff(id));
      COMMENT ON COLUMN forms.u1 IS '创建人编号';
      COMMENT ON COLUMN forms.u2 IS '审核人ID';`,
    expected: [['staff', '创建', 'forms'], ['staff', '审核', 'forms']],
  },
  {
    domain: '组织 · 上下级自引用',
    sql: `CREATE TABLE employees(id INT PRIMARY KEY, manager_id INT REFERENCES employees(id));`,
    expected: [['employees', '管理', 'employees']],
  },
  {
    domain: '项目 · 多租户复合外键',
    sql: `CREATE TABLE projects(tenant_id INT, id INT, PRIMARY KEY(tenant_id,id));
      CREATE TABLE tasks(id INT PRIMARY KEY, tenant_id INT, project_id INT,
        FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id));`,
    expected: [['projects', '包含', 'tasks']],
  },
  {
    domain: '供应链 · 供应商与商品',
    sql: `CREATE TABLE suppliers(id INT PRIMARY KEY);
      CREATE TABLE products(id INT PRIMARY KEY, supplier_id INT);
      ALTER TABLE products ADD CONSTRAINT fk_supplier FOREIGN KEY(supplier_id) REFERENCES suppliers(id);`,
    expected: [['suppliers', '供应', 'products']],
  },
  {
    domain: '权限 · 角色与菜单',
    sql: `CREATE TABLE roles(id INT PRIMARY KEY);
      CREATE TABLE menus(id INT PRIMARY KEY, role_id INT REFERENCES roles(id));`,
    expected: [['roles', '访问', 'menus']],
  },
  {
    domain: '反例 · 汇率中的 from 和 to 不表示收发消息',
    sql: `CREATE TABLE currencies(code TEXT PRIMARY KEY);
      CREATE TABLE exchange_rates(id INTEGER PRIMARY KEY, from_currency TEXT REFERENCES currencies(code),
        to_currency TEXT REFERENCES currencies(code), rate REAL);`,
    expected: [['currencies', '关联', 'exchange_rates'], ['currencies', '关联', 'exchange_rates']],
  },
  {
    domain: '反例 · MySQL 普通字段说明不能直接当作动词',
    sql: `CREATE TABLE x_base(id INT PRIMARY KEY);
      CREATE TABLE x_link(id INT PRIMARY KEY, base_id INT COMMENT '业务编号',
        FOREIGN KEY(base_id) REFERENCES x_base(id));`,
    expected: [['x_base', '关联', 'x_link']],
  },
  {
    domain: '反例 · 只有用户外键不足以推断拥有或创建',
    sql: `CREATE TABLE users(id INTEGER PRIMARY KEY);
      CREATE TABLE t_035(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id));`,
    expected: [['users', '关联', 't_035']],
  },
  {
    domain: '出版 · 作者与出版机构',
    sql: `CREATE TABLE authors(id INTEGER PRIMARY KEY);
      CREATE TABLE publishers(id INTEGER PRIMARY KEY);
      CREATE TABLE books(isbn TEXT PRIMARY KEY, author_id INT REFERENCES authors(id), publisher_id INT REFERENCES publishers(id));`,
    expected: [['authors', '撰写/创作/著作/编写/著有/写作', 'books'], ['publishers', '出版/发行', 'books']],
  },
  {
    domain: '客服 · 工单开立与经办',
    sql: `CREATE TABLE support_agents(id BIGINT PRIMARY KEY);
      CREATE TABLE support_tickets(id BIGINT PRIMARY KEY, created_by BIGINT REFERENCES support_agents(id), assigned_to BIGINT REFERENCES support_agents(id), subject TEXT);`,
    expected: [['support_agents', '创建/新建/登记/开立/发起/提交', 'support_tickets'], ['support_agents', '承办/经办/处理/负责/受理/接单', 'support_tickets']],
  },
  {
    domain: '物联网 · 传感器采集读数',
    sql: `CREATE TABLE sensors(id INTEGER PRIMARY KEY, serial_number TEXT);
      CREATE TABLE sensor_readings(id INTEGER PRIMARY KEY, sensor_id INTEGER REFERENCES sensors(id), reading REAL, sampled_at TEXT);`,
    expected: [['sensors', '采集/上报/产生/生成/记录/测量/上传/提供', 'sensor_readings']],
  },
  {
    domain: '内容管理 · 表名为技术代码，列注释区分发布和编辑',
    sql: `CREATE TABLE cms.usr(id BIGINT PRIMARY KEY);
      CREATE TABLE cms.art(id BIGINT PRIMARY KEY, actor1 BIGINT REFERENCES cms.usr(id), actor2 BIGINT REFERENCES cms.usr(id));
      COMMENT ON TABLE cms.usr IS '用户表';
      COMMENT ON TABLE cms.art IS '文章信息表';
      COMMENT ON COLUMN cms.art.actor1 IS '发布者编号';
      COMMENT ON COLUMN cms.art.actor2 IS '最后修改人ID';`,
    expected: [['usr', '发布/发表/刊发', 'art'], ['usr', '修改/编辑/更新/修订', 'art']],
  },
  {
    domain: '行政区划 · 上级编码自引用',
    sql: `CREATE TABLE [行政区划表]([区划编码] TEXT PRIMARY KEY, [上级区划编码] TEXT, [名称] TEXT, FOREIGN KEY([上级区划编码]) REFERENCES [行政区划表]([区划编码]));`,
    expected: [['行政区划表', '包含/下辖/管辖/管理/辖有', '行政区划表']],
  },
  {
    domain: '招聘 · 候选人投递简历',
    sql: `CREATE TABLE candidates(id INT PRIMARY KEY) COMMENT='求职者';
      CREATE TABLE resumes(id INT PRIMARY KEY, owner_id INT, content TEXT, FOREIGN KEY(owner_id) REFERENCES candidates(id)) COMMENT='简历';
      CREATE TABLE job_applications(id INT PRIMARY KEY, applicant_id INT, resume_id INT, FOREIGN KEY(applicant_id) REFERENCES candidates(id), FOREIGN KEY(resume_id) REFERENCES resumes(id)) COMMENT='职位申请';`,
    expected: [['candidates', '拥有/持有', 'resumes'], ['candidates', '申请/提交/投递/发起', 'job_applications'], ['resumes', '用于/对应/关联/随附/附于', 'job_applications']],
  },
  {
    domain: '交通运营 · 起降机场不能当成消息收发人',
    sql: `CREATE TABLE airports(code CHAR(3) PRIMARY KEY);
      CREATE TABLE flights(id INT PRIMARY KEY, from_airport CHAR(3) REFERENCES airports(code), to_airport CHAR(3) REFERENCES airports(code));`,
    expected: [['airports', '关联/始发/起飞/出发/发出/起点/出港', 'flights'], ['airports', '关联/到达/降落/抵达/终点/进港', 'flights']],
  },
  {
    domain: '数字钱包 · 同表两种交易角色',
    sql: `CREATE TABLE wallets(id BIGINT PRIMARY KEY);
      CREATE TABLE transfers(id BIGINT PRIMARY KEY, from_wallet_id BIGINT NOT NULL REFERENCES wallets(id), to_wallet_id BIGINT NOT NULL REFERENCES wallets(id), amount NUMERIC(16,2));`,
    expected: [['wallets', '转出/付款/支付/汇出', 'transfers'], ['wallets', '转入/收款/收取/汇入', 'transfers']],
  },
  {
    domain: '库存调拨 · 不可将仓库调拨视为支付或消息',
    sql: `CREATE TABLE warehouses(id BIGINT PRIMARY KEY);
      CREATE TABLE stock_transfers(id BIGINT PRIMARY KEY, from_warehouse_id BIGINT, to_warehouse_id BIGINT, quantity INT);
      ALTER TABLE stock_transfers ADD FOREIGN KEY(from_warehouse_id) REFERENCES warehouses(id);
      ALTER TABLE stock_transfers ADD FOREIGN KEY(to_warehouse_id) REFERENCES warehouses(id);`,
    expected: [['warehouses', '调出/转出/出库/发出/移出/关联', 'stock_transfers'], ['warehouses', '调入/转入/入库/接收/移入/关联', 'stock_transfers']],
  },
  {
    domain: '内容分类 · 多词前缀与批注',
    sql: `CREATE TABLE cms_categories(category_id INT PRIMARY KEY);
      CREATE TABLE cms_articles(article_id INT PRIMARY KEY, category_id INT NOT NULL COMMENT '所属分类编号', FOREIGN KEY(category_id) REFERENCES cms_categories(category_id));`,
    expected: [['cms_categories', '包含/收录/归类/涵盖/管理', 'cms_articles']],
  },
  {
    domain: '数据清理 · 备注出现历史角色但语义已失效',
    sql: `CREATE TABLE accounts(id BIGINT PRIMARY KEY);
      CREATE TABLE migration_rows(id BIGINT PRIMARY KEY, acct_ref BIGINT REFERENCES accounts(id));
      COMMENT ON COLUMN migration_rows.acct_ref IS '旧系统原审核人字段，现已废弃';`,
    expected: [['accounts', '关联', 'migration_rows']],
  },
  {
    domain: '行政办公 · 字段中包含一段角色名，实际引用的是部门',
    sql: `CREATE TABLE departments(id INTEGER PRIMARY KEY);
      CREATE TABLE asset_register(id INTEGER PRIMARY KEY, owner_department_id INTEGER REFERENCES departments(id), approver_department_id INTEGER REFERENCES departments(id));`,
    expected: [['departments', '拥有/持有/管理/负责/归属/关联', 'asset_register'], ['departments', '审批/审核/关联', 'asset_register']],
  },
]
