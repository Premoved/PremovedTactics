/**
 * The Premoved umbrella: one account and one set of terms on premoved.com for every product.
 * `api` stays null until the shared backend (api.premoved.com) is live; until then everything in
 * PremovedTactics is kept in this browser, and the account links lead to premoved.com.
 */
export const PREMOVED_SITE = 'https://premoved.com';
export const PREMOVED_API: string | null = null;

export const ACCOUNT_URL = `${PREMOVED_SITE}/account`;
export const TERMS_URL = `${PREMOVED_SITE}/terms`;
export const PRIVACY_URL = `${PREMOVED_SITE}/privacy`;
export const THIRD_PARTY_URL = `${PREMOVED_SITE}/third-party?app=tactics`;
export const CONTACT_EMAIL = 'contact@premoved.com';
export const SOURCE_CODE_URL = 'https://github.com/Premoved/PremovedTactics';
export const LICENSE_URL = 'https://github.com/Premoved/PremovedTactics/blob/main/LICENSE.md';

/** Sign-in and sign-out on premoved.com, coming back to the page the user was on. */
export function signInUrl(returnTo: string): string {
	return `${PREMOVED_SITE}/login?return=${encodeURIComponent(returnTo)}`;
}

export function signOutUrl(returnTo: string): string {
	return `${PREMOVED_SITE}/logout?return=${encodeURIComponent(returnTo)}`;
}
