/**
 * R3: „Strážce · Hradba“ for the window Postava, which `app.ts` builds and no feature reaches. One for the page: the feature `answers` writes it, the window
 * reads it whenever it draws itself.
 */
let key: string | null = null;
export const setOwnBranchKey = (nameKey: string | null): void => void (key = nameKey);
export const ownBranchKey = (): string | null => key;
