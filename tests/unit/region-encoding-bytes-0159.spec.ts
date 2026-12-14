import {expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {encodings} from '../fixtures/region-encoding-inputs.ts'

// 0.15.9 lib-content (docs/content-0159.md): encodeRecords shares the byte writer, reader and exactDigits of encode.ts
// (exported from the module, not from /content). Every version 1 and version 2 file below has the length and SHA-256 it
// had before (hashed at 9fd4fb6).
const before = {
  "slices default": [7329, 'ea595239d81d195e9728aee24c4f7ea38d3a0193c38dbacd8c39a9a5a102ec01'],
  "slices v1": [26727, 'da86414f6cb910f29ad03c433051071fd14434f50086be3d64045bd0b1e626f4'],
  "slices v2": [7329, 'ea595239d81d195e9728aee24c4f7ea38d3a0193c38dbacd8c39a9a5a102ec01'],
  "slices digits 2": [7132, '2d546df633e672620ec18b63ed020a566a49a99aa308a218b207288247777821'],
  "slices digits 2 v1": [26530, '4071ace8a57b03be431182c062b7b07ed9a8dd3cfad4593ec23350bbc6843de1'],
  "slice default": [4115, 'b5ee12ae79369ac17e2bb664dc7220a7873a997260f3855b5ab62d8e3f23492c'],
  "slice v2": [3765, '7068f699f601ae107fc5964fa1abb359758650d89175c4327ebb95078d90c2e0'],
  "topology detail": [7482, '3491d6e14b80d01537ee9b9bfa49ebfb04a52a160c57ef2d753da4a1cbb0a7cc'],
  "topology detail v1 digits 3": [26708, '80d7b1c07e10cf7918fa1f89bcccfa27d8895ff9117017a389c95a94f96636b3'],
  "topology digits 1": [6967, '1dd38d4f93be424f31ad8f27c16dacfa9ca06cc76825ca1db5f2417deaa5fd1f'],
  "irrational raw": [580, '163725b5a97ebdb23a3de23e2dfbab09640d9cc267c1ae71ddfd071014a560aa'],
  "irrational digits 4": [375, '4c2d756fe5afcce5dcc69ee9bc02b4ff2017d56704e8c70ff0df05428f2d32db'],
}
test('region files are written byte for byte as before the records encoding', () => {
  const now = encodings()
  expect(Object.keys(now)).toEqual(Object.keys(before))
  for (const [name, bytes] of Object.entries(now)) expect([name, bytes.length, createHash('sha256').update(bytes).digest('hex')]).toEqual([name, ...before[name as keyof typeof before]])
  // Both versions, raw 64-bit numbers and detail ranks are among them.
  expect(new Set(Object.values(now).map(bytes => bytes[4]))).toEqual(new Set([1, 2]))
  expect(now['irrational raw'][5] & 1).toBe(1)
  expect(now['topology detail'][5] & 2).toBe(2)
})
