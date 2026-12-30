import zhCN from '../messages.zh-CN'
import en from '../messages.en'

const cjkPattern = /[\u4e00-\u9fff]/

describe('i18n catalogs', () => {
  it('keeps structured locale keys in sync', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhCN).sort())
  })

  it('keeps English structured messages translated', () => {
    const allowedCjkKeys = new Set(['language.zhCN'])
    const untranslated = Object.entries(en)
      .filter(([key]) => !allowedCjkKeys.has(key))
      .filter(([, value]) => cjkPattern.test(value))

    expect(untranslated).toEqual([])
  })
})
