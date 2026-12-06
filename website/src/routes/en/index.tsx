import Home from '~/components/Home';

/** Explicit English landing — prerendered at `/en/` and always kept in English. */
export default function IndexEn() {
  return <Home locale='en' />;
}
