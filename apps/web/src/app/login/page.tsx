import type { ReactNode } from "react";
import { AuthConsole } from "../../components/auth/auth-console";

export default function LoginPage(): ReactNode {
  return <AuthConsole mode="login" />;
}
