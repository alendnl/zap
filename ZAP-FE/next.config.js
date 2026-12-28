/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      { source: "/faculty/questions/new", destination: "/admin/questions?new=1", permanent: false },
      { source: "/faculty/questions", destination: "/admin/questions", permanent: false },
      { source: "/admin/studio/attendance", destination: "/admin/attendance", permanent: false },
      { source: "/admin/studio/mcq", destination: "/admin/mcq", permanent: false },
      { source: "/admin/studio/coding", destination: "/admin/questions", permanent: false },
      { source: "/admin/studio/contests", destination: "/admin/contests", permanent: false },
      { source: "/admin/studio", destination: "/admin/questions", permanent: false },
      { source: "/admin/dashboard/users", destination: "/admin/users", permanent: false },
      { source: "/admin/dashboard/contests", destination: "/admin/contests/analytics", permanent: false },
      { source: "/admin/dashboard", destination: "/admin/users", permanent: false },
    ];
  },
};

module.exports = nextConfig;
