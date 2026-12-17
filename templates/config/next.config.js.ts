import { code } from "ts-poet";

export const writeNextConfig = () => code`
/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingExcludes: { "/*": ["./scripts/acaraje-*.ts", "./acaraje-design.json", "./node_modules/acaraje/**/*"] },
  typescript: {
    ignoreBuildErrors: false,
  },
};

module.exports = nextConfig;
`;

export default writeNextConfig;
