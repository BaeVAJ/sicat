import axios from 'axios';
import { clearMobileToken, getMobileToken, isMobileApp } from './mobileAuth';


const client = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  withCredentials: true,
  headers: {
    'X-SICAT-Client': isMobileApp() ? 'mobile' : 'web',
  },
});

client.interceptors.request.use(async (config) => {
  if(isMobileApp()){
    const token = await getMobileToken();
    if(token){
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

client.interceptors.response.use(
  (res) => res,
  async (err) => {
    const url = err.config?.url || '';
    const isAuthProbeOrAction =
      url.includes('/auth/login') ||
      url.includes('/auth/me') ||
      url.includes('/auth/logout');
    const isAlreadyOnLogin =
      typeof window !== 'undefined' &&
      window.location.pathname.toLowerCase() === '/login';

     if (err.response?.status === 401 && !url.includes('auth/login')){
      await clearMobileToken();
     }

    if (err.response?.status === 401 && !isAuthProbeOrAction && !isAlreadyOnLogin) {
      window.location.href = '/Login';
    }
    return Promise.reject(err);
  }
);

export default client;
