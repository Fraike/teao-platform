import {
  listEmployees, getEmployee, createEmployee,
  updateEmployee, resignEmployee, getContractReminders, replaceEmployees,
} from "../services/employees.js";
import { disableEmployeeAccount, saveEmployeeRegistrationWecom, setUserWecomUserid } from "../services/users.js";
import { organizationStore } from "./organization.ts";
import { jwtAuth, requirePermission, requireAnyPermission } from "../middleware/jwt-auth.js";

export function registerEmployeeRoutes(app) {

  app.get("/api/employees", jwtAuth, requirePermission("employee_view"), (req, res) => {
    const { status } = req.query;
    res.json(listEmployees(status || null));
  });

  app.get("/api/employees/active-names", jwtAuth, requireAnyPermission(["employee_view","assembly","injection"]), (_req, res) => {
    res.json(listEmployees("active").map(({ name }) => ({ name })));
  });

  app.get("/api/employees/reminders", jwtAuth, requirePermission("employee_view"), (_req, res) => {
    res.json(getContractReminders());
  });

  app.get("/api/employees/:id", jwtAuth, requirePermission("employee_view"), (req, res) => {
    const emp = getEmployee(req.params.id);
    if (!emp) return res.status(404).json({ error: "员工不存在" });
    res.json(emp);
  });

  app.post("/api/employees/import", jwtAuth, requirePermission("employee_edit"), async (req, res) => {
    try {
      const result = await replaceEmployees(req.body?.records);
      res.json({ ok: true, data: result });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || "导入失败" });
    }
  });

  app.post("/api/employees", jwtAuth, requirePermission("employee_edit"), async (req, res) => {
    const { wecomBinding, wecomUserid, registrationWecomUserid, ...data } = req.body ?? {};
    if (wecomBinding !== undefined || registrationWecomUserid !== undefined ||
        (wecomUserid !== undefined && typeof wecomUserid !== "string")) {
      return res.status(400).json({ error: "企业微信账号参数无效" });
    }
    if (!data.name || !data.department || !data.position) {
      return res.status(400).json({ error: "姓名、部门、职位为必填项" });
    }
    try {
      const value = wecomUserid?.trim();
      const emp = await createEmployee(value ? { ...data, registrationWecomUserid: value } : data,
        value ? (next, employees, commit) => saveEmployeeRegistrationWecom(
          null, next, employees, organizationStore().confirmedLinks, commit,
        ) : undefined);
      if (emp.error) return res.status(emp.status || 400).json({ error: emp.error });
      return res.status(201).json(emp);
    } catch {
      return res.status(500).json({ error: "保存员工信息失败，请稍后重试" });
    }
  });

  app.put("/api/employees/:id", jwtAuth, requirePermission("employee_edit"), async (req, res) => {
    const { wecomBinding, wecomUserid, registrationWecomUserid, ...data } = req.body ?? {};
    if (registrationWecomUserid !== undefined ||
        (wecomUserid !== undefined && (typeof wecomUserid !== "string" || wecomBinding !== undefined))) {
      return res.status(400).json({ error: "企业微信账号参数无效" });
    }
    if (wecomBinding !== undefined) {
      if (req.user.role !== "admin") return res.status(403).json({ error: "仅管理员可以修改企业微信账号" });
      if (!wecomBinding || typeof wecomBinding.userId !== "string" || typeof wecomBinding.value !== "string") {
        return res.status(400).json({ error: "企业微信账号参数无效" });
      }
    }
    const persistEdit = (previous, next, save, employees) => {
      const organization = organizationStore();
      const commit = () => organization.commitEmployeeEdit(previous, next, save);
      if (wecomUserid !== undefined) {
        return saveEmployeeRegistrationWecom(previous, next, employees, organization.confirmedLinks, commit);
      }
      if (!wecomBinding) {
        commit();
        return {};
      }
      return setUserWecomUserid(wecomBinding.userId, wecomBinding.value, {
        isCurrent: () => organization.employeeAccount(previous.id)?.id === wecomBinding.userId,
        commit,
      });
    };
    try {
      const emp = await updateEmployee(req.params.id,
        wecomUserid === undefined ? data : { ...data, registrationWecomUserid: wecomUserid.trim() },
        persistEdit);
      if (!emp) return res.status(404).json({ error: "员工不存在" });
      if (emp.error) return res.status(emp.status || 400).json({ error: emp.error });
      res.json(emp);
    } catch (error) {
      const status = error.status === 409 ? 409 : 500;
      res.status(status).json({ error: status === 409 ? error.message : "保存员工信息失败，请稍后重试" });
    }
  });

  app.delete("/api/employees/:id", jwtAuth, requirePermission("employee_resign"), async (req, res) => {
    try {
      const organization = organizationStore();
      const emp = await resignEmployee(req.params.id, (employee, roster, save) =>
        disableEmployeeAccount(req.user.id, users => organization.resignationAccount(employee, roster, users), save));
      if (!emp) return res.status(404).json({ error: "员工不存在" });
      if (emp.error) return res.status(emp.status).json({ error: emp.error });
      res.json(emp);
    } catch (error) {
      const status = error.status === 409 ? 409 : 500;
      res.status(status).json({ error: status === 409 ? error.message : "确认离职失败，请稍后重试" });
    }
  });
}
