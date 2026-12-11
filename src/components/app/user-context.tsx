"use client";

import { createContext, useContext } from "react";
import type { MeDto } from "@/contracts/auth";

const UserContext = createContext<MeDto | null>(null);

export function UserProvider({ user, children }: { user: MeDto; children: React.ReactNode }) {
  return <UserContext.Provider value={user}>{children}</UserContext.Provider>;
}

export function useUser(): MeDto {
  const u = useContext(UserContext);
  if (!u) throw new Error("useUser must be used inside the signed-in layout");
  return u;
}
