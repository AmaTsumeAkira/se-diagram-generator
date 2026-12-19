-- 公寓报修管理系统 · 演示数据结构（MySQL 方言，仅含建表定义）
CREATE TABLE owners (
  owner_id VARCHAR(32) PRIMARY KEY COMMENT '业主编号',
  name VARCHAR(48) NOT NULL COMMENT '姓名',
  phone VARCHAR(20) COMMENT '联系电话',
  room_no VARCHAR(24) NOT NULL COMMENT '房间号'
) COMMENT='业主';

CREATE TABLE facilities (
  facility_id VARCHAR(32) PRIMARY KEY COMMENT '设施编号',
  name VARCHAR(64) NOT NULL COMMENT '设施名称',
  location VARCHAR(128) NOT NULL COMMENT '所在位置',
  warranty_until DATE COMMENT '保修截止日'
) COMMENT='设施';

CREATE TABLE technicians (
  technician_id VARCHAR(32) PRIMARY KEY COMMENT '维修人员编号',
  name VARCHAR(48) NOT NULL COMMENT '姓名',
  phone VARCHAR(20) COMMENT '联系电话',
  skill_type VARCHAR(32) COMMENT '工种'
) COMMENT='维修人员';

CREATE TABLE administrators (
  admin_id VARCHAR(32) PRIMARY KEY COMMENT '管理员编号',
  name VARCHAR(48) NOT NULL COMMENT '姓名',
  phone VARCHAR(20) COMMENT '联系电话'
) COMMENT='管理员';

CREATE TABLE repair_orders (
  order_id VARCHAR(32) PRIMARY KEY COMMENT '报修单号',
  owner_id VARCHAR(32) NOT NULL COMMENT '业主编号',
  facility_id VARCHAR(32) NOT NULL COMMENT '设施编号',
  admin_id VARCHAR(32) COMMENT '派单管理员',
  technician_id VARCHAR(32) COMMENT '维修人员编号',
  description VARCHAR(500) NOT NULL COMMENT '故障描述',
  status SMALLINT NOT NULL DEFAULT 0 COMMENT '工单状态',
  created_at DATETIME NOT NULL COMMENT '创建时间',
  FOREIGN KEY (owner_id) REFERENCES owners(owner_id),
  FOREIGN KEY (facility_id) REFERENCES facilities(facility_id),
  FOREIGN KEY (admin_id) REFERENCES administrators(admin_id),
  FOREIGN KEY (technician_id) REFERENCES technicians(technician_id)
) COMMENT='报修单';

CREATE TABLE repair_reviews (
  review_id VARCHAR(32) PRIMARY KEY COMMENT '评价编号',
  order_id VARCHAR(32) NOT NULL UNIQUE COMMENT '报修单号',
  score SMALLINT NOT NULL COMMENT '评分',
  content VARCHAR(500) COMMENT '评价内容',
  FOREIGN KEY (order_id) REFERENCES repair_orders(order_id)
) COMMENT='维修评价';
