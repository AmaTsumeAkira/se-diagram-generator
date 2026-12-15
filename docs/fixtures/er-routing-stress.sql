-- 部门
CREATE TABLE departments (id INT PRIMARY KEY, name VARCHAR(80));
-- 职位
CREATE TABLE positions (id INT PRIMARY KEY, name VARCHAR(80));
-- 员工
CREATE TABLE employees (
  id INT PRIMARY KEY, name VARCHAR(80), department_id INT, position_id INT, manager_id INT,
  FOREIGN KEY (department_id) REFERENCES departments(id),
  FOREIGN KEY (position_id) REFERENCES positions(id),
  FOREIGN KEY (manager_id) REFERENCES employees(id)
);
-- 工资
CREATE TABLE salaries (id INT PRIMARY KEY, employee_id INT, amount DECIMAL(12,2), FOREIGN KEY (employee_id) REFERENCES employees(id));
-- 待办事项
CREATE TABLE tasks (id INT PRIMARY KEY, employee_id INT, title VARCHAR(120), FOREIGN KEY (employee_id) REFERENCES employees(id));
-- 消息（同一张表的两个外键指向员工）
CREATE TABLE messages (
  id INT PRIMARY KEY, sender_id INT, recipient_id INT, content VARCHAR(255),
  FOREIGN KEY (sender_id) REFERENCES employees(id),
  FOREIGN KEY (recipient_id) REFERENCES employees(id)
);
-- 系统配置（独立模块）
CREATE TABLE settings (id INT PRIMARY KEY, name VARCHAR(80));
