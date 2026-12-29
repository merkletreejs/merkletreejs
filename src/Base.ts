import { Buffer } from 'buffer'
import CryptoJS from 'crypto-js'

export class Base {
  /**
   * print
   * @desc Prints out a visual representation of the merkle tree.
   * @example
   *```js
   *tree.print()
   *```
   */
  print (): void {
    Base.print(this)
  }

  /**
   * bufferIndexOf
   * @desc Returns the first index of which given buffer is found in array.
   * @param {Buffer[]} haystack - Array of buffers.
   * @param {Buffer} needle - Buffer to find.
   * @return {Number} - Index number
   *
   * @example
   * ```js
   *const index = tree.bufferIndexOf(haystack, needle)
   *```
   */
  protected bufferIndexOf (
    array: Buffer[],
    element: Buffer,
    isSorted: boolean = false
  ): number {
    if (isSorted) {
      return this.binarySearch(array, element, Buffer.compare)
    }

    const eqChecker = (buffer1, buffer2) => buffer1.equals(buffer2)
    return this.linearSearch(array, element, eqChecker)
  }

  /**
   * binarySearch
   * @desc Returns the first index of which given item is found in array using binary search.
   * @param {Buffer[]} array - Array of items.
   * @param {Buffer} element - Item to find.
   * @param {Function} compareFunction
   * @return {Number} - Index number
   *
   * @example
   * ```js
   *const index = MerkleTree.binarySearch(array, element, Buffer.compare)
   *```
   */
  static binarySearch (
    array: Buffer[],
    element: Buffer,
    compareFunction: (a: unknown, b: unknown) => number
  ): number {
    let start = 0
    let end = array.length - 1

    // Iterate while start not meets end
    while (start <= end) {
      // Find the mid index
      const mid = Math.floor((start + end) / 2)

      // Check if the mid value is greater than, equal to, or less than search element.
      const ordering = compareFunction(array[mid], element)

      // If element is present at mid, start iterating for searching first appearance.
      if (ordering === 0) {
        // Linear reverse iteration until the first matching item index is found.
        for (let i = mid - 1; i >= 0; i--) {
          if (compareFunction(array[i], element) === 0) continue
          return i + 1
        }
        return 0
      } /* Else look in left or right half accordingly */ else if (ordering < 0) {
        start = mid + 1
      } else {
        end = mid - 1
      }
    }

    return -1
  }

  /**
   * binarySearch
   * @desc Returns the first index of which given item is found in array using binary search.
   * @param {Buffer[]} array - Array of items.
   * @param {Buffer} element - Item to find.
   * @param {Function} compareFunction
   * @return {Number} - Index number
   *
   * @example
   * ```js
   *const index = tree.binarySearch(array, element, Buffer.compare)
   *```
   */
  binarySearch (
    array: Buffer[],
    element: Buffer,
    compareFunction: (a: unknown, b: unknown) => number
  ): number {
    return Base.binarySearch(array, element, compareFunction)
  }

  /**
   * linearSearch
   * @desc Returns the first index of which given item is found in array using linear search.
   * @param {Buffer[]} array - Array of items.
   * @param {Buffer} element - Item to find.
   * @param {Function} eqChecker
   * @return {Number} - Index number
   *
   * @example
   * ```js
   *const index = MerkleTree.linearSearch(array, element, (a, b) => a === b)
   *```
   */
  static linearSearch (array: Buffer[], element: Buffer, eqChecker: (a: unknown, b: unknown) => boolean):number {
    for (let i = 0; i < array.length; i++) {
      if (eqChecker(array[i], element)) {
        return i
      }
    }

    return -1
  }

  /**
   * linearSearch
   * @desc Returns the first index of which given item is found in array using linear search.
   * @param {Buffer[]} array - Array of items.
   * @param {Buffer} element - Item to find.
   * @param {Function} eqChecker
   * @return {Number} - Index number
   *
   * @example
   * ```js
   *const index = tree.linearSearch(array, element, (a, b) => a === b)
   *```
   */
  linearSearch (array: Buffer[], element: Buffer, eqChecker: (a: unknown, b: unknown) => boolean):number {
    return Base.linearSearch(array, element, eqChecker)
  }

  /**
   * bufferify
   * @desc Returns a buffer type for the given value.
   * @param {String|Number|Object|Buffer|ArrayBuffer} value
   * @return {Buffer}
   *
   * @example
   * ```js
   *const buf = MerkleTree.bufferify('0x1234')
   *```
   */
  static bufferify (value: any): Buffer {
    if (!Buffer.isBuffer(value)) {
      // crypto-js support
      if (typeof value === 'object' && value.words) {
        return Buffer.from(value.toString(CryptoJS.enc.Hex), 'hex')
      } else if (Base.isHexString(value)) {
        const hexString = value.replace('0x', '')
        const paddedHexString = hexString.length % 2 ? '0' + hexString : hexString
        return Buffer.from(paddedHexString, 'hex')
      } else if (typeof value === 'string') {
        return Buffer.from(value)
      } else if (typeof value === 'bigint') {
        const hexString = value.toString(16).length % 2 ? '0' + value.toString(16) : value.toString(16)
        return Buffer.from(hexString, 'hex')
      } else if (value instanceof Uint8Array) {
        return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      } else if (typeof value === 'number') {
        let s = value.toString()
        if (s.length % 2) {
          s = `0${s}`
        }
        return Buffer.from(s, 'hex')
      } else if (ArrayBuffer.isView(value)) {
        return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      }
    }

    return value
  }

  /**
   * bufferifyFn
   * @desc Returns a function that will bufferify the return value.
   * @param {Function}
   * @return {Function}
   *
   * @example
   * ```js
   *const fn = MerkleTree.bufferifyFn((value) => sha256(value))
   *```
   */
  static bufferifyFn (f: any): any {
    if (typeof f !== 'function') {
      throw new Error(`bufferifyFn expects a function, received: ${typeof f}`)
    }

    // A crypto-js hash function needs its input as a WordArray, and the result
    // of calling it with a Buffer is thrown away. After `f` has returned a
    // crypto-js WordArray for one Buffer, do not call it with a Buffer again.
    // Any other result, such as undefined, does not change how `f` is called.
    let needsWordArray = false

    return (value: any): Buffer => {
      if (!(needsWordArray && Buffer.isBuffer(value))) {
        const v = f(value)
        if (Buffer.isBuffer(v)) {
          return v
        }

        if (Base.isHexString(v)) {
          const hexString = v.replace('0x', '')
          const paddedHexString = hexString.length % 2 ? '0' + hexString : hexString
          return Buffer.from(paddedHexString, 'hex')
        }

        if (typeof v === 'string') {
          return Buffer.from(v)
        }

        if (typeof v === 'bigint') {
          const hexString = v.toString(16).length % 2 ? '0' + v.toString(16) : v.toString(16)
          return Buffer.from(hexString, 'hex')
        }

        if (ArrayBuffer.isView(v)) {
          return Buffer.from(v.buffer, v.byteOffset, v.byteLength)
        }

        if (Buffer.isBuffer(value) && Base.isPlainWordArray(v)) {
          needsWordArray = true
        }
      }

      if (Buffer.isBuffer(value)) {
        const result = f(Base.bufferToWordArray(value))
        if (Base.isPlainWordArray(result)) {
          return Base.wordArrayToBuffer(result)
        }

        return Buffer.from(result.toString(CryptoJS.enc.Hex), 'hex')
      }

      // crypto-js support
      return Buffer.from(
        f(CryptoJS.enc.Hex.parse(value.toString('hex'))).toString(
          CryptoJS.enc.Hex
        ),
        'hex'
      )
    }
  }

  // Same words and sigBytes as CryptoJS.enc.Hex.parse(value.toString('hex')).
  private static bufferToWordArray (value: Buffer): any {
    const length = value.length
    const words: number[] = []
    let i = 0
    for (; i + 4 <= length; i += 4) {
      words.push(value.readInt32BE(i))
    }

    if (i < length) {
      let word = 0
      for (let shift = 24; i < length; i++, shift -= 8) {
        word |= value[i] << shift
      }
      words.push(word)
    }

    const WordArrayInit: any = CryptoJS.lib.WordArray.init
    return new WordArrayInit(words, length)
  }

  // True for a WordArray of this crypto-js copy that still has its own toString.
  private static isPlainWordArray (value: any): boolean {
    return typeof value === 'object' && value !== null &&
      Object.prototype.isPrototypeOf.call(CryptoJS.lib.WordArray, value) &&
      value.toString === CryptoJS.lib.WordArray.toString &&
      Array.isArray(value.words) &&
      Number.isInteger(value.sigBytes) && value.sigBytes >= 0
  }

  // Same bytes as Buffer.from(value.toString(CryptoJS.enc.Hex), 'hex').
  private static wordArrayToBuffer (value: any): Buffer {
    const words = value.words
    const length = value.sigBytes
    const buffer = Buffer.allocUnsafe(length)
    for (let i = 0; i < length; i++) {
      buffer[i] = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff
    }

    return buffer
  }

  bigNumberify (value: any): BigInt {
    return Base.bigNumberify(value)
  }

  static bigNumberify (value: any): BigInt {
    if (typeof value === 'bigint') {
      return value
    }

    if (typeof value === 'string') {
      if (value.startsWith('0x') && Base.isHexString(value)) {
        // Remove '0x' and ensure even-length hex string
        const hexString = value.replace('0x', '')
        const paddedHexString = hexString.length % 2 ? '0' + hexString : (hexString || '0')
        return BigInt('0x' + paddedHexString)
      }
      return BigInt(value)
    }

    if (Buffer.isBuffer(value)) {
      // Convert buffer to hex string and ensure even-length hex string
      const hexString = value.toString('hex')
      const paddedHexString = hexString.length % 2 ? '0' + hexString : (hexString || '0')
      return BigInt('0x' + paddedHexString)
    }

    if (value instanceof Uint8Array) {
      // Convert Uint8Array to hex string and ensure even-length hex string
      const hexString = Buffer.from(value).toString('hex')
      const paddedHexString = hexString.length % 2 ? '0' + hexString : (hexString || '0')
      return BigInt('0x' + paddedHexString)
    }

    if (typeof value === 'number') {
      return BigInt(value)
    }

    throw new Error('cannot bigNumberify')
  }

  /**
   * isHexString
   * @desc Returns true if value is a hex string.
   * @param {String} value
   * @return {Boolean}
   *
   * @example
   * ```js
   *console.log(MerkleTree.isHexString('0x1234'))
   *```
   */
  static isHexString (v: string): boolean {
    return typeof v === 'string' && /^(0x)?[0-9A-Fa-f]*$/.test(v)
  }

  /**
   * print
   * @desc Prints out a visual representation of the given merkle tree.
   * @param {Object} tree - Merkle tree instance.
   * @return {String}
   * @example
   *```js
   *MerkleTree.print(tree)
   *```
   */
  static print (tree: any): void {
    console.log(tree.toString())
  }

  /**
   * bufferToHex
   * @desc Returns a hex string with 0x prefix for given buffer.
   * @param {Buffer} value
   * @return {String}
   * @example
   *```js
   *const hexStr = tree.bufferToHex(Buffer.from('A'))
   *```
   */
  bufferToHex (value: Buffer, withPrefix: boolean = true): string {
    return Base.bufferToHex(value, withPrefix)
  }

  /**
   * bufferToHex
   * @desc Returns a hex string with 0x prefix for given buffer.
   * @param {Buffer} value
   * @return {String}
   * @example
   *```js
   *const hexStr = MerkleTree.bufferToHex(Buffer.from('A'))
   *```
   */
  static bufferToHex (value: Buffer, withPrefix: boolean = true): string {
    return `${withPrefix ? '0x' : ''}${(value || Buffer.alloc(0)).toString(
      'hex'
    )}`
  }

  /**
   * bufferify
   * @desc Returns a buffer type for the given value.
   * @param {String|Number|Object|Buffer} value
   * @return {Buffer}
   *
   * @example
   * ```js
   *const buf = tree.bufferify('0x1234')
   *```
   */
  bufferify (value: any): Buffer {
    return Base.bufferify(value)
  }

  /**
   * bufferifyFn
   * @desc Returns a function that will bufferify the return value.
   * @param {Function}
   * @return {Function}
   *
   * @example
   * ```js
   *const fn = tree.bufferifyFn((value) => sha256(value))
   *```
   */
  bufferifyFn (f: any): any {
    return Base.bufferifyFn(f)
  }

  /**
   * isHexString
   * @desc Returns true if value is a hex string.
   * @param {String} value
   * @return {Boolean}
   *
   * @example
   * ```js
   *console.log(MerkleTree.isHexString('0x1234'))
   *```
   */
  protected isHexString (value: string): boolean {
    return Base.isHexString(value)
  }

  /**
   * log2
   * @desc Returns the log2 of number.
   * @param {Number} value
   * @return {Number}
   */
  protected log2 (n: number): number {
    return n === 1 ? 0 : 1 + this.log2((n / 2) | 0)
  }

  /**
   * zip
   * @desc Returns true if value is a hex string.
   * @param {String[]|Number[]|Buffer[]} a - first array
   * @param {String[]|Number[]|Buffer[]} b -  second array
   * @return {String[][]|Number[][]|Buffer[][]}
   *
   * @example
   * ```js
   *const zipped = tree.zip(['a', 'b'],['A', 'B'])
   *console.log(zipped) // [ [ 'a', 'A' ], [ 'b', 'B' ] ]
   *```
   */
  protected zip (a: any[], b: any[]): any[][] {
    return a.map((e, i) => [e, b[i]])
  }

  static hexZeroPad (hexStr: string, length: number) {
    return '0x' + hexStr.replace('0x', '').padStart(length, '0')
  }

  bufferArrayIncludes (bufferArray: Buffer[], targetBuffer: Buffer): boolean {
    return bufferArray.some(buffer => buffer.equals(targetBuffer ?? Buffer.alloc(0)))
  }
}

export default Base
