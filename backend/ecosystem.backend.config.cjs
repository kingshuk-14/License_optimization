// Local run of the Spring Boot backend (port 8080) against a local PostgreSQL 16; also serves the built SPA from ../dist
module.exports = {
  apps: [{
    name: 'backend',
    cwd: '/home/user/webapp/backend',
    script: '/home/user/tools/jdk-21.0.13.1+2/bin/java',
    args: '-Xmx1g -jar target/rise-license-suite.jar',
    env: { DB_URL: 'jdbc:postgresql://localhost:5432/postgres', DB_USER: 'rise', DB_PASSWORD: 'rise', JWT_SECRET: 'local-dev-secret-local-dev-secret-0001', FRONTEND_DIR: 'file:/home/user/webapp/dist/', PORT: 8080 },
    watch: false, instances: 1, exec_mode: 'fork', autorestart: false
  }]
}
