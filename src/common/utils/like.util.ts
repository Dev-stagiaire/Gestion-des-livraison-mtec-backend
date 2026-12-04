/** Motif ILIKE « contient » : \, % et _ saisis par l'utilisateur sont cherchés tels quels. */
export const containsPattern = (term: string): string => `%${term.trim().replace(/[\\%_]/g, '\\$&')}%`;
