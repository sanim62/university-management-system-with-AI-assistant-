import { useEffect, useState } from "react";
import { api, getAdminScope } from "../../api/client";

export const TERM_CODES = ["1-1", "1-2", "2-1", "2-2", "3-1", "3-2", "4-1", "4-2"];

/** Flat list of every department + institute name the admin may pick from. */
export function useAllDepartments() {
  const [groups, setGroups] = useState(null);
  useEffect(() => {
    api.adminDepartments().then(setGroups).catch(() => {});
  }, []);
  return groups
    ? [
        ...groups.faculties.flatMap((g) => g.departments.map((d) => d.name)),
        ...groups.institutes.map((inst) => inst.name),
      ]
    : [];
}

/**
 * Department choice for an admin page. A department admin is fixed to their own department;
 * a main admin picks from every department.
 */
export function useDepartmentChoice() {
  const scope = getAdminScope();
  const locked = scope?.level === "department" ? scope.department : "";
  const all = useAllDepartments();
  const [department, setDepartment] = useState(locked);
  return { department, setDepartment, departments: locked ? [locked] : all, locked };
}
