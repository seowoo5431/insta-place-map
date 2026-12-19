export const NICKNAME_MAX_LENGTH = 24;

export function validateNickname(input: string): string | null {
  if (/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/u.test(input)) return null;
  const value = input.trim();
  return Array.from(value).length <= NICKNAME_MAX_LENGTH && /[^\s\u200b\u200c\u200d\ufeff]/u.test(value)
    ? value : null;
}
