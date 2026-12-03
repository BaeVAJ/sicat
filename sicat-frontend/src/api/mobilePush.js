import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';
import client from './client';
import { isMobileApp } from './mobileAuth';

const PUSH_TOKEN_KEY = 'sicat_fcm_token';
let listenersRegistrados = false;

async function enviarTokenAlServidor(token) {
  if (!token) return;
  await Preferences.set({ key: PUSH_TOKEN_KEY, value: token });
  await client.post('/push/token', {
    token,
    plataforma: Capacitor.getPlatform(),
  });
}

export async function registrarPushMovil() {
  if (!isMobileApp()) return;

  try {
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return;

    if (!listenersRegistrados) {
      listenersRegistrados = true;

      await PushNotifications.addListener('registration', async ({ value }) => {
        try {
          await enviarTokenAlServidor(value);
        } catch (err) {
          console.warn('[SICAT Push] No se pudo registrar token en backend:', err?.message || err);
        }
      });

      await PushNotifications.addListener('registrationError', (err) => {
        console.warn('[SICAT Push] Error de registro FCM:', err);
      });

      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const route = action?.notification?.data?.route;
        if (typeof route === 'string' && route.startsWith('/')) {
          window.location.href = route;
        }
      });
    }

    await PushNotifications.register();
  } catch (err) {
    console.warn('[SICAT Push] Error iniciando push:', err?.message || err);
  }
}

export async function desregistrarPushMovil() {
  if (!isMobileApp()) return;

  try {
    const { value: token } = await Preferences.get({ key: PUSH_TOKEN_KEY });
    if (token) {
      // Ojo: en Axios, DELETE con body requiere pasar { data: ... }
      await client.delete('/push/token', { data: { token } });
    }
  } catch {
    // Si la sesión ya expiró, igual limpiamos localmente
  } finally {
    await Preferences.remove({ key: PUSH_TOKEN_KEY });
  }
}