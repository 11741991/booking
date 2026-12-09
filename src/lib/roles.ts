export type Role = "hunter" | "closer" | "admin" | "rop" | "teacher";

export type AppUser = {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  is_active: boolean;
  auth_user_id: string | null;
  /** языки, которые ведёт преподаватель: en, zh; пусто — любой */
  teach_langs?: string[] | null;
};

export const ROLE_LABELS: Record<Role, string> = {
  hunter: "Хантер",
  closer: "Клоузер",
  rop: "РОП",
  admin: "Админ",
  teacher: "Преподаватель",
};

/** Только преподаватель: разделы продаж ему не нужны */
export const isTeacherOnly = (roles: Role[]) => roles.length > 0 && roles.every((r) => r === "teacher");
