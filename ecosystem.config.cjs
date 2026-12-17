module.exports = {
  apps: [{
    name: 'tunisian-reader',
    script: 'index.js',
    instances: 1,
    watch: false,
    env_production: { NODE_ENV: 'production' }
  }]
};
