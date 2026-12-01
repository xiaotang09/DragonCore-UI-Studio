/* 测试 suite 注册器：各 suite 文件只注册，不直接运行 */
window.DC_TEST = {
  suites: [],
  suite(name, fn) {
    this.suites.push({ name, fn });
  }
};
