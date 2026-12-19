-- 园区报修示例。保留 10 个显式外键，结算复核人需要在预览中确认。
CREATE TABLE companies (id INT PRIMARY KEY) COMMENT='物业公司';

CREATE TABLE employees (
  id INT PRIMARY KEY,
  company_id INT COMMENT '关系：聘用',
  FOREIGN KEY (company_id) REFERENCES companies(id)
) COMMENT='物业员工';

CREATE TABLE repair_forms (
  id INT PRIMARY KEY,
  applicant_ref INT COMMENT '现场报修人',
  FOREIGN KEY (applicant_ref) REFERENCES employees(id)
) COMMENT='报修单';

CREATE TABLE crews (
  id INT PRIMARY KEY,
  staff_ref INT COMMENT '班组负责人',
  FOREIGN KEY (staff_ref) REFERENCES employees(id)
) COMMENT='维修班组';

CREATE TABLE schedules (
  id INT PRIMARY KEY,
  team_id INT COMMENT '关系：执行',
  form_id INT COMMENT '关系：生成',
  FOREIGN KEY (team_id) REFERENCES crews(id),
  FOREIGN KEY (form_id) REFERENCES repair_forms(id)
) COMMENT='派工计划';

CREATE TABLE job_records (
  id INT PRIMARY KEY,
  form_id INT COMMENT '关系：包含',
  tech_ref INT COMMENT '上门维修人员',
  FOREIGN KEY (form_id) REFERENCES repair_forms(id),
  FOREIGN KEY (tech_ref) REFERENCES employees(id)
) COMMENT='维修记录';

CREATE TABLE expense_forms (
  id INT PRIMARY KEY,
  cashier_ref INT COMMENT '打款方',
  form_id INT COMMENT '关系：产生',
  check_id INT COMMENT '财务复核人员',
  FOREIGN KEY (cashier_ref) REFERENCES employees(id),
  FOREIGN KEY (form_id) REFERENCES repair_forms(id)
) COMMENT='费用结算单';

CREATE TABLE certificates (
  id INT PRIMARY KEY,
  holder_id INT COMMENT '关系：持有',
  FOREIGN KEY (holder_id) REFERENCES employees(id)
) COMMENT='技能证书';
