import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Ayodhya Police — Leave Management Portal',
    short_name: 'Ayodhya Leave',
    description:
      'Official Leave Management, GD Desk, and Force Tracking Portal for Ayodhya Police.',
    start_url: '/login',
    display: 'standalone',
    background_color: '#F8FAFC',
    theme_color: '#0F2744',
    orientation: 'portrait-primary',
    icons: [
      {
        src: '/icon.jpg',
        sizes: '512x512',
        type: 'image/jpeg',
      },
      {
        src: '/apple-icon.jpg',
        sizes: '180x180',
        type: 'image/jpeg',
      },
    ],
  };
}
