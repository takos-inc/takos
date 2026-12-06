import Home from '~/components/Home';

/** Root landing — prerendered in Japanese for no-JS readability, with client
 *  auto-detection matching browser JA/EN preference (defaulting to EN). */
export default function IndexRoot() {
  return <Home locale='ja' autoDetect />;
}
