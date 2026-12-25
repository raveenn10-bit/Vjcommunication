import type { Permission, TaxPolicy } from "@vj/domain";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { si } from "./si";
import { api, get, mode, store } from "./api";

export interface Me {
  id: string; login: string; displayName: string; isOwner: boolean; roleName: string | null; businessPerms: string[]; environment: string; demoMode: boolean; pinSet: boolean; freshPassword: boolean; demoAvailable: boolean;
  branches: { id: string; code: string; name: string; active: boolean; perms: string[]; maxDiscountBp: number; roleName: string }[];
  business: { displayName: string; locale: "en" | "si"; logoAssetId: string | null; tax: TaxPolicy; version: number };
}
interface Session {
  me: Me | null | undefined; branchId: string; setBranchId: (id: string) => void; lang: "en" | "si"; setLang: (l: "en" | "si") => void; t: (s: string) => string;
  can: (p: Permission, branch?: string) => boolean; biz: (p: Permission) => boolean; refresh: () => Promise<unknown>; signOut: () => Promise<void>; online: boolean;
}
const Ctx = createContext<Session>(null as never);
export const useSession = () => useContext(Ctx);
export const useMe = () => useSession().me!;
export const useT = () => useSession().t;

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient(), [out, setOut] = useState(false);
  const q = useQuery({ queryKey: ["me"], queryFn: () => get<Me>("/auth/me").then((m) => { mode.demo = m.demoMode; return m; }).catch((e) => { if (e.status === 401) return null; throw e; }), staleTime: 60_000, retry: 1 });
  const me = out ? null : q.isError ? null : q.data;
  const [lang, setLangState] = useState<"en" | "si" | null>(store.get("vj_lang") as "en" | "si" | null), [picked, setPicked] = useState(store.get("vj_branch") ?? "");
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const gone = () => { setOut(true); qc.removeQueries({ predicate: (x) => x.queryKey[0] !== "me" }); }, up = () => setOnline(true), down = () => setOnline(false);
    addEventListener("vj:signed-out", gone); addEventListener("online", up); addEventListener("offline", down);
    return () => { removeEventListener("vj:signed-out", gone); removeEventListener("online", up); removeEventListener("offline", down); };
  }, [qc]);
  const language = lang ?? me?.business.locale ?? "en";
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const value = useMemo<Session>(() => {
    const branchId = me?.branches.some((b) => b.id === picked) ? picked : me?.branches.length === 1 ? me.branches[0]!.id : "";
    return {
      me, branchId, online, lang: language, setBranchId: (id) => { setPicked(id); store.set("vj_branch", id); }, setLang: (l) => { setLangState(l); store.set("vj_lang", l); },
      t: (s) => (language === "si" ? si[s] ?? s : s),
      can: (p, b = branchId) => !!me?.branches.some((x) => (!b || x.id === b) && x.perms.includes(p)), biz: (p) => !!me?.businessPerms.includes(p),
      refresh: async () => { setOut(false); await qc.invalidateQueries({ queryKey: ["me"] }); },
      signOut: async () => { await api("POST", "/auth/logout", {}).catch(() => {}); try { sessionStorage.clear(); } catch { /* optional */ } store.set("vj_branch", null); qc.clear(); setOut(true); },
    };
  }, [me, picked, online, language, qc]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
