module.exports = function missingStyleLoader() {
  throw new Error(this.getOptions().message)
}
