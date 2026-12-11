/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,
  experimental: {
    // MongoDB 驅動程式有選用的原生相依套件，交給 Node 直接載入，不經 webpack 打包
    serverComponentsExternalPackages: ['mongodb'],
  },
};

if (process.env.DOCKER_BUILD === '1') {
  nextConfig.output = 'standalone';
}

module.exports = nextConfig;
