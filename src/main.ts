import './style.css';
import { App } from './app/app';
import { detectLang, setLang } from './i18n';
import { getTheme } from './ui/theme';

document.documentElement.dataset.theme = getTheme();
const root = document.getElementById('root')!;
try {
  await setLang(detectLang(), false);
  new App(root);
} catch (e: any) {
  root.innerHTML = `<pre style="color:#ff8aa5;padding:24px;white-space:pre-wrap">WonderVFX could not start.\n\n${e?.stack ?? e}</pre>`;
  console.error(e);
}
