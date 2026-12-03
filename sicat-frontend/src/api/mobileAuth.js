import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const TOKEN_KEY = 'auth_token';

export const isMobileApp = ()=> Capacitor.isNativePlatform();

export async function getMobileToken() {
    if (!isMobileApp()) return '';
    const { value } = await Preferences.get({ key: TOKEN_KEY });
    return value || '';
}

export async function setMobileToken(token) {
    if (!isMobileApp() || !token) return;
    await Preferences.set({ key: TOKEN_KEY, value: String(token) });
}

export async function clearMobileToken() {
    if (!isMobileApp()) return;
    await Preferences.remove({ key: TOKEN_KEY });
}