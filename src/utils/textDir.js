// Right to left when the text has any Hebrew, Arabic or other right-to-left character. The editor's post box and mark mode share this
// rule: `dir="auto"` would turn a Hebrew post that starts with an English word left to right.
const RTL = /[\u0591-\u07FF\u200F\u202B\u202E\uFB1D-\uFDFD\uFE70-\uFEFC]/

export const detectRTL = (text) => RTL.test(text)
