import type { DefaultSession } from "next-auth";
import type { Role } from "@/lib/constants";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: Role;
      sportId?: string | null;
      /** Session version at sign-in; the server rejects the session once the account's version moves on. */
      sv?: number;
    } & DefaultSession["user"];
  }
  interface User {
    id: string;
    role: Role;
    sportId?: string | null;
    sv?: number;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    uid: string;
    role: Role;
    sportId?: string | null;
    sv?: number;
  }
}
