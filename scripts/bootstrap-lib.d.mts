export function insert(table: string, o: Record<string, unknown>): string;
export function hashPassword(pw: string): string;
export function bootstrap(o: { businessName: string; ownerLogin?: string; ownerName?: string; ownerPassword?: string; setupTokenHash?: string; ids?: Record<string, string> }): { sql: string[]; id: Record<string, string> };
