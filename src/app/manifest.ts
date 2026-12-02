import type { MetadataRoute } from 'next';

/** Lets the site be added to a phone's Home Screen and open like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Wonk Football League',
    short_name: 'Wonk',
    description: 'Playoff odds, trades and the Wonk Sportsbook.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0d1b3e',
    theme_color: '#0e1219',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
