import type { ReactNode } from "react";
import { AuthConsole } from "../../components/auth/auth-console";

export default function RegisterPage(): ReactNode {
  return <AuthConsole mode="register" />;
}
