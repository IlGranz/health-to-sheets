// Native entry: defines the automatic sync's background task (it must exist before anything is
// mounted, because Android may start the app only to run it), then registers the one screen.
import { registerRootComponent } from 'expo';
import './src/lib/autosync';
import App from './src/App';

registerRootComponent(App);
