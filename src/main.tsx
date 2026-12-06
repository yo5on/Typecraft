import { render } from 'preact';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/space-grotesk';
import './ui/tokens.css';
import './ui/base.css';
import './ui/motion.css';
import { App } from './app/App';

const root = document.getElementById('app')!;
root.textContent = ''; // drop the crawler fallback in index.html; render() would keep it
render(<App />, root);
