import { Buffer } from 'buffer'
import reverse from 'buffer-reverse'
import SHA256 from 'crypto-js/sha256'
import treeify from 'treeify'
import Base from './Base'

// TODO: Clean up and DRY up code
// Disclaimer: The multiproof code is unaudited and may possibly contain serious issues. It's in a hacky state as is and needs to be rewritten.

type TValue = Buffer | BigInt | string | number | null | undefined
type THashFnResult = Buffer | string
type THashFn = (value: TValue) => Buffer
type TLeaf = Buffer
type TLayer = any
type TLeafLookup = {
  leaves: TLeaf[]
  size: number
  calls: number
  usable: boolean
  // first index of every distinct leaf
  first: Map<string, number> | null
  // last index, only for leaves that appear more than once
  last: Map<string, number> | null
}
type TFillDefaultHash = (idx?: number, hashFn?: THashFn) => THashFnResult

export interface Options {
  /** If set to `true`, an odd node will be duplicated and combined to make a pair to generate the layer hash. */
  duplicateOdd?: boolean
  /** If set to `true`, the leaves will hashed using the set hashing algorithms. */
  hashLeaves?: boolean
  /** If set to `true`, constructs the Merkle Tree using the [Bitcoin Merkle Tree implementation](http://www.righto.com/2014/02/bitcoin-mining-hard-way-algorithms.html). Enable it when you need to replicate Bitcoin-constructed Merkle Trees. In Bitcoin Merkle Trees, single nodes are combined with themselves, and each output hash is hashed again. */
  isBitcoinTree?: boolean
  /** If set to `true`, the leaves will be sorted. Recommended for use of multiProofs. */
  sortLeaves?: boolean
  /** If set to `true`, the hashing pairs will be sorted. */
  sortPairs?: boolean
  /** If set to `true`, the leaves and hashing pairs will be sorted. */
  sort?: boolean
  /** If defined, the resulting hash of this function will be used to fill in odd-numbered layers. */
  fillDefaultHash?: TFillDefaultHash | Buffer | string
  /** If set to `true`, the resulting tree will be a complete tree. Recommended for use of multiProofs. */
  complete?: boolean;

  concatenator?: (inputs: Buffer[]) => Buffer | Buffer[] | BigInt[]
}

/**
 * Class reprensenting a Merkle Tree
 * @namespace MerkleTree
 */
export class MerkleTree extends Base {
  private duplicateOdd: boolean = false
  private hashFn: THashFn
  private concatenator: any
  private hashLeaves: boolean = false
  private isBitcoinTree: boolean = false
  private leaves: TLeaf[] = []
  private layers: TLayer[] = []
  private sortLeaves: boolean = false
  private sortPairs: boolean = false
  private sort: boolean = false
  private fillDefaultHash: TFillDefaultHash | null = null
  private complete: boolean = false
  private leafLookup: TLeafLookup | null = null
  // True after getLeaves() or getLayers() has returned the tree's own arrays.
  // Those arrays are then copied before they are changed in place.
  private arraysShared: boolean = false
  // False while the layers are being computed, and after a hash function or
  // concatenator has thrown. Only complete layers are updated in place.
  private layersComplete: boolean = false
  // Number of leaves the caller gave. With fillDefaultHash, `leaves` also
  // holds the fill values after them.
  private unfilledLeafCount: number = 0

  /**
   * @desc Constructs a Merkle Tree.
   * All nodes and leaves are stored as Buffers.
   * Lonely leaf nodes are promoted to the next level up without being hashed again.
   * @param {Buffer[]} leaves - Array of hashed leaves. Each leaf must be a Buffer.
   * @param {Function} hashFunction - Hash function to use for hashing leaves and nodes
   * @param {Object} options - Additional options
   * @example
   *```js
   *const MerkleTree = require('merkletreejs')
   *const crypto = require('crypto')
   *
   *function sha256(data) {
   *  // returns Buffer
   *  return crypto.createHash('sha256').update(data).digest()
   *}
   *
   *const leaves = ['a', 'b', 'c'].map(value => keccak(value))
   *
   *const tree = new MerkleTree(leaves, sha256)
   *```
   */
  constructor (leaves: any[], hashFn = SHA256, options: Options = {}) {
    super()

    if (options.complete) {
      if (options.isBitcoinTree) {
        throw new Error('option "complete" is incompatible with "isBitcoinTree"')
      }
      if (options.duplicateOdd) {
        throw new Error('option "complete" is incompatible with "duplicateOdd"')
      }
    }

    this.isBitcoinTree = !!options.isBitcoinTree
    this.hashLeaves = !!options.hashLeaves
    this.sortLeaves = !!options.sortLeaves
    this.sortPairs = !!options.sortPairs
    this.complete = !!options.complete

    if (options.fillDefaultHash) {
      if (typeof options.fillDefaultHash === 'function') {
        this.fillDefaultHash = options.fillDefaultHash
      } else if (Buffer.isBuffer(options.fillDefaultHash) || typeof options.fillDefaultHash === 'string') {
        this.fillDefaultHash = (idx?: number, hashFn?: THashFn):THashFnResult => options.fillDefaultHash as THashFnResult
      } else {
        throw new Error('method "fillDefaultHash" must be a function, Buffer, or string')
      }
    }

    this.sort = !!options.sort
    if (this.sort) {
      this.sortLeaves = true
      this.sortPairs = true
    }

    this.duplicateOdd = !!options.duplicateOdd

    if (options.concatenator) {
      this.concatenator = options.concatenator
    } else {
      this.concatenator = Buffer.concat
    }

    if (typeof hashFn !== 'function') {
      throw new Error('hashFn must be a function')
    }

    this.hashFn = this.bufferifyFn(hashFn)
    this.processLeaves(this.hashLeaves ? leaves.map(this.hashFn) : leaves)
  }

  public getOptions () {
    return {
      complete: this.complete,
      isBitcoinTree: this.isBitcoinTree,
      hashLeaves: this.hashLeaves,
      sortLeaves: this.sortLeaves,
      sortPairs: this.sortPairs,
      sort: this.sort,
      fillDefaultHash: this.fillDefaultHash?.toString() ?? null,
      duplicateOdd: this.duplicateOdd
    }
  }

  // Builds the tree from `leaves`. They are the caller's leaves, already
  // hashed when the hashLeaves option is set, and without fill values.
  private processLeaves (leaves: TLeaf[]) {
    this.leafLookup = null
    this.leaves = leaves.map(this.bufferify)
    if (this.sortLeaves) {
      this.leaves = this.leaves.sort(Buffer.compare)
    }

    this.unfilledLeafCount = this.leaves.length
    if (this.fillDefaultHash) {
      for (let i = this.leaves.length; i < Math.pow(2, Math.ceil(Math.log2(this.leaves.length))); i++) {
        this.leaves.push(this.bufferify(this.fillDefaultHash(i, this.hashFn)))
      }
    }

    this.createHashes(this.leaves)
  }

  // The caller's leaves, as a new array without the fill values.
  private unfilledLeaves (): TLeaf[] {
    return this.leaves.slice(0, this.unfilledLeafCount)
  }

  // Returns the parent of the pair that starts at even index `i`.
  // This is one step of createHashes for a layer that is hashed in full.
  private hashNodePair (nodes: any[], i: number): any {
    const isLonely = i + 1 === nodes.length
    if (isLonely) {
      const data = nodes[i]
      if (this.isBitcoinTree) {
        // Bitcoin method of duplicating the odd ending nodes
        const hash = this.hashFn(this.concatenator([reverse(data), reverse(data)]))
        return reverse(this.hashFn(hash))
      }

      if (!this.duplicateOdd) {
        // promote the node without hashing it again
        return data
      }
    }

    let left = nodes[i]
    let right = isLonely ? left : nodes[i + 1]

    if (this.isBitcoinTree) {
      left = reverse(left)
      right = reverse(right)
    }

    let combined = [left, right]
    if (this.sortPairs) {
      // Array.sort does not pass undefined to the comparator
      if (left === undefined || right === undefined) {
        combined.sort(Buffer.compare)
      } else if (Buffer.compare(right, left) < 0) {
        combined = [right, left]
      }
    }

    const hash = this.hashFn(this.concatenator(combined))

    // double hash if bitcoin tree
    return this.isBitcoinTree ? reverse(this.hashFn(hash)) : hash
  }

  // Number of leaves that are hashed in pairs to make the second layer. In a
  // complete tree whose leaf count is not a power of two, the leaves after
  // them move up one layer as they are.
  private pairedLeafCount (leafCount: number): number {
    return this.complete && !Number.isInteger(Math.log2(leafCount))
      ? (2 * leafCount) - (2 ** Math.ceil(Math.log2(leafCount)))
      : leafCount
  }

  private createHashes (nodes: any[]) {
    this.layersComplete = false
    this.layers = [nodes]
    this.arraysShared = false
    while (nodes.length > 1) {
      const layerIndex = this.layers.length
      const layer = []

      this.layers.push(layer)

      const layerLimit = layerIndex === 1 ? this.pairedLeafCount(nodes.length) : nodes.length

      for (let i = 0; i < nodes.length; i += 2) {
        if (i >= layerLimit) {
          for (let j = layerLimit; j < nodes.length; j++) {
            layer.push(nodes[j])
          }
          break
        }

        layer.push(this.hashNodePair(nodes, i))
      }

      nodes = layer
    }

    this.layersComplete = true
  }

  // True when a change to one leaf only changes the nodes on its path to the
  // root, so the other nodes can be kept.
  private canRehashPath (): boolean {
    return this.layersComplete && this.layers[0] === this.leaves && !this.sortLeaves && !this.complete
  }

  // Recomputes the nodes above leaf `index`. `layers[0]` must already hold the
  // new leaves, and every layer in `layers` must be safe to change in place.
  private rehashPath (layers: any[], index: number) {
    this.layersComplete = false
    let level = 0
    let nodes = layers[0]
    while (nodes.length > 1) {
      const parentLength = (nodes.length + 1) >> 1
      let parent = layers[level + 1]
      if (!parent) {
        parent = []
        layers[level + 1] = parent
      }
      if (parent.length > parentLength) {
        parent.length = parentLength
      }

      index = index >> 1
      parent[index] = this.hashNodePair(nodes, index * 2)
      nodes = parent
      level++
    }

    layers.length = level + 1
    this.layersComplete = true
  }

  // Makes `this.leaves` and `this.layers` safe to change in place. A caller
  // that holds arrays from getLeaves() or getLayers() keeps the old ones.
  private unshareArrays () {
    if (!this.arraysShared) {
      return
    }

    const leaves = this.leaves.slice()
    const layers = [leaves]
    for (let i = 1; i < this.layers.length; i++) {
      layers.push(this.layers[i].slice())
    }

    this.leaves = leaves
    this.layers = layers
    this.arraysShared = false
  }

  /**
   * addLeaf
   * @desc Adds a leaf to the tree and re-calculates layers.
   * @param {String|Buffer} - Leaf
   * @param {Boolean} - Set to true if the leaf should be hashed before being added to tree.
   * @example
   *```js
   *tree.addLeaf(newLeaf)
   *```
   */
  addLeaf (leaf: TLeaf, shouldHash: boolean = false) {
    if (shouldHash || this.hashLeaves) {
      leaf = this.hashFn(leaf)
    }

    const node = this.bufferify(leaf)
    const count = this.unfilledLeafCount
    if (this.canRehashPath() && Buffer.isBuffer(node)) {
      if (count < this.leaves.length) {
        // the new leaf takes the place of a fill value
        this.unshareArrays()
        this.leafLookup = null
        this.leaves[count] = node
        this.unfilledLeafCount = count + 1
        this.rehashPath(this.layers, count)
        return
      }

      if (!this.fillDefaultHash) {
        this.unshareArrays()
        this.leafLookup = null
        this.leaves.push(node)
        this.unfilledLeafCount = count + 1
        this.rehashPath(this.layers, count)
        return
      }
    }

    const leaves = this.unfilledLeaves()
    leaves.push(node)
    this.processLeaves(leaves)
  }

  /**
   * addLeaves
   * @desc Adds multiple leaves to the tree and re-calculates layers.
   * @param {String[]|Buffer[]} - Array of leaves
   * @param {Boolean} - Set to true if the leaves should be hashed before being added to tree.
   * @example
   *```js
   *tree.addLeaves(newLeaves)
   *```
   */
  addLeaves (leaves: TLeaf[], shouldHash: boolean = false) {
    if (!Array.isArray(leaves)) {
      throw new Error('leaves must be an array')
    }

    if (shouldHash || this.hashLeaves) {
      leaves = leaves.map(this.hashFn)
    }

    const nodes: any[] = []
    let allBuffers = true
    for (let i = 0; i < leaves.length; i++) {
      nodes.push(this.bufferify(leaves[i]))
      allBuffers = allBuffers && Buffer.isBuffer(nodes[i])
    }

    // Appending k leaves one at a time costs about k * depth hashes.
    // A full rebuild costs about one hash per leaf.
    const total = this.unfilledLeafCount + nodes.length
    if (
      this.canRehashPath() && !this.fillDefaultHash && allBuffers &&
      nodes.length > 0 && nodes.length * (Math.log2(total) + 1) < total
    ) {
      this.unshareArrays()
      this.leafLookup = null
      let i = 0
      try {
        for (; i < nodes.length; i++) {
          this.leaves.push(nodes[i])
          this.unfilledLeafCount = this.leaves.length
          this.rehashPath(this.layers, this.leaves.length - 1)
        }
      } finally {
        // If a hash threw, keep every new leaf, as a full rebuild does. The
        // layers are then incomplete and the next change rebuilds them.
        for (i++; i < nodes.length; i++) {
          this.leaves.push(nodes[i])
        }
        this.unfilledLeafCount = this.leaves.length
      }
      return
    }

    this.processLeaves(this.unfilledLeaves().concat(nodes))
  }

  /**
   * getLeaves
   * @desc Returns array of leaves of Merkle Tree.
   * @return {Buffer[]}
   * @example
   *```js
   *const leaves = tree.getLeaves()
   *```
   */
  getLeaves (values?: any[]):Buffer[] {
    if (Array.isArray(values)) {
      if (this.hashLeaves) {
        values = values.map(this.hashFn)
      }

      if (this.sortLeaves) {
        // the binary search in bufferIndexOf needs sorted values
        values = values.slice().sort(Buffer.compare)
      }

      if (!this.sortLeaves && values.length >= 16 && values.every(Buffer.isBuffer)) {
        const wanted = new Set<string>()
        for (let i = 0; i < values.length; i++) {
          wanted.add(values[i].toString('latin1'))
        }

        return this.leaves.filter(leaf => Buffer.isBuffer(leaf)
          ? wanted.has(leaf.toString('latin1'))
          : this.bufferIndexOf(values, leaf, false) !== -1)
      }

      return this.leaves.filter(leaf => this.bufferIndexOf(values, leaf, this.sortLeaves) !== -1)
    }

    this.arraysShared = true
    return this.leaves
  }

  removeLeaf (index: number): Buffer {
    if (!this.isValidLeafIndex(index)) {
      throw new Error(`"${index}" is not a valid leaf index. Expected to be [0, ${this.getLeafCount() - 1}]`)
    }

    const removed = this.leaves[index]
    const leaves = this.unfilledLeaves()
    if (index < leaves.length) {
      leaves.splice(index, 1)
    }

    this.processLeaves(leaves)
    return removed
  }

  updateLeaf (index: number, value: Buffer, shouldHash: boolean = false): void {
    if (!this.isValidLeafIndex(index)) {
      throw new Error(`"${index}" is not a valid leaf index. Expected to be [0, ${this.getLeafCount() - 1}]`)
    }

    if (shouldHash || this.hashLeaves) value = this.hashFn(value)

    const node = this.bufferify(value)
    // a fill value that is updated becomes one of the caller's leaves
    const count = Math.max(this.unfilledLeafCount, index + 1)
    if (this.canRehashPath() && Buffer.isBuffer(node)) {
      this.unshareArrays()
      this.leafLookup = null
      this.leaves[index] = node
      this.unfilledLeafCount = count
      this.rehashPath(this.layers, index)
      return
    }

    const leaves = this.leaves.slice(0, count)
    leaves[index] = node
    this.processLeaves(leaves)
  }

  /**
   * getLeaf
   * @desc Returns the leaf at the given index.
   * @param {Number} - Index number
   * @return {Buffer}
   * @example
   *```js
   *const leaf = tree.getLeaf(1)
   *```
   */
  getLeaf (index: number):Buffer {
    if (index < 0 || index > this.leaves.length - 1) {
      return Buffer.from([])
    }

    return this.leaves[index]
  }

  /**
   * getHexLeaf
   * @desc Returns the leaf at the given index as a hex string.
   * @param {Number} - Index number
   * @return {String}
   * @example
   *```js
   *const leaf = tree.getHexLeaf(1)
   *```
   */
  getHexLeaf (index: number):string {
    return this.bufferToHex(this.getLeaf(index))
  }

  /**
   * getLeafIndex
   * @desc Returns the index of the given leaf, or -1 if the leaf is not found.
   * @param {String|Buffer} - Target leaf
   * @return {number}
   * @example
   *```js
   *const leaf = Buffer.from('abc')
   *const index = tree.getLeafIndex(leaf)
   *```
   */
  getLeafIndex (target: TLeaf):number {
    target = this.bufferify(target)
    const lookup = Buffer.isBuffer(target) ? this.getLeafLookup() : null
    if (lookup) {
      const found = lookup.first.get(target.toString('latin1'))
      if (found === undefined) {
        return -1
      }
      if (Buffer.isBuffer(this.leaves[found]) && this.leaves[found].equals(target)) {
        return found
      }
    }

    const leaves = this.leaves
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i]
      if (leaf.equals(target)) {
        return i
      }
    }

    return -1
  }

  // Returns a map from leaf bytes to leaf index, or null when a linear scan
  // has to be used. Building the map costs about as much as 16 scans, so it is
  // built on the 16th lookup after the leaves last changed. Before that, a
  // lookup costs the same as it did without the map.
  private getLeafLookup (): TLeafLookup | null {
    const leaves = this.leaves
    let lookup = this.leafLookup
    if (!lookup || lookup.leaves !== leaves || lookup.size !== leaves.length) {
      lookup = { leaves, size: leaves.length, calls: 0, usable: true, first: null, last: null }
      this.leafLookup = lookup
    }

    if (!lookup.usable) {
      return null
    }

    if (!lookup.first) {
      lookup.calls++
      if (lookup.calls < 16) {
        return null
      }

      const first = new Map<string, number>()
      const last = new Map<string, number>()
      for (let i = 0; i < leaves.length; i++) {
        const leaf = leaves[i]
        if (!Buffer.isBuffer(leaf)) {
          lookup.usable = false
          return null
        }

        const key = leaf.toString('latin1')
        if (first.has(key)) {
          last.set(key, i)
        } else {
          first.set(key, i)
        }
      }

      lookup.first = first
      lookup.last = last
    }

    return lookup
  }

  // Returns the index of the first leaf that equals `leaf`, like
  // `bufferIndexOf(this.leaves, leaf, this.sortLeaves)`.
  private firstLeafIndexOf (leaf: any): number {
    const lookup = !this.sortLeaves && Buffer.isBuffer(leaf) ? this.getLeafLookup() : null
    if (lookup) {
      const found = lookup.first.get(leaf.toString('latin1'))
      if (found === undefined) {
        return -1
      }
      if (Buffer.isBuffer(this.leaves[found]) && this.leaves[found].equals(leaf)) {
        return found
      }
    }

    return this.bufferIndexOf(this.leaves, leaf, this.sortLeaves)
  }

  /**
   * getLeafCount
   * @desc Returns the total number of leaves.
   * @return {number}
   * @example
   *```js
   *const count = tree.getLeafCount()
   *```
   */
  getLeafCount (): number {
    return this.leaves.length
  }

  /**
   * getHexLeaves
   * @desc Returns array of leaves of Merkle Tree as hex strings.
   * @return {String[]}
   * @example
   *```js
   *const leaves = tree.getHexLeaves()
   *```
   */
  getHexLeaves ():string[] {
    return this.leaves.map(leaf => this.bufferToHex(leaf))
  }

  /**
   * marshalLeaves
   * @desc Returns array of leaves of Merkle Tree as a JSON string.
   * @param {String[]|Buffer[]} - Merkle tree leaves
   * @return {String} - List of leaves as JSON string
   * @example
   *```js
   *const jsonStr = MerkleTree.marshalLeaves(leaves)
   *```
   */
  static marshalLeaves (leaves: any[]):string {
    return JSON.stringify(leaves.map(leaf => MerkleTree.bufferToHex(leaf)), null, 2)
  }

  /**
   * unmarshalLeaves
   * @desc Returns array of leaves of Merkle Tree as a Buffers.
   * @param {String|Object} - JSON stringified leaves
   * @return {Buffer[]} - Unmarshalled list of leaves
   * @example
   *```js
   *const leaves = MerkleTree.unmarshalLeaves(jsonStr)
   *```
   */
  static unmarshalLeaves (jsonStr: string | object):Buffer[] {
    let parsed :any = null
    if (typeof jsonStr === 'string') {
      parsed = JSON.parse(jsonStr)
    } else if (jsonStr instanceof Object) {
      parsed = jsonStr
    } else {
      throw new Error('Expected type of string or object')
    }

    if (!parsed) {
      return []
    }

    if (!Array.isArray(parsed)) {
      throw new Error('Expected JSON string to be array')
    }

    return parsed.map(MerkleTree.bufferify)
  }

  /**
   * getLayers
   * @desc Returns multi-dimensional array of all layers of Merkle Tree, including leaves and root.
   * @return {Buffer[][]}
   * @example
   *```js
   *const layers = tree.getLayers()
   *```
   */
  getLayers ():Buffer[][] {
    this.arraysShared = true
    return this.layers
  }

  /**
   * getHexLayers
   * @desc Returns multi-dimensional array of all layers of Merkle Tree, including leaves and root as hex strings.
   * @return {String[][]}
   * @example
   *```js
   *const layers = tree.getHexLayers()
   *```
   */
  getHexLayers ():string[][] {
    return this.layers.reduce((acc: string[][], item: Buffer[]) => {
      if (Array.isArray(item)) {
        acc.push(item.map(layer => this.bufferToHex(layer)))
      } else {
        acc.push(item)
      }

      return acc
    }, [])
  }

  /**
   * getLayersFlat
   * @desc Returns single flat array of all layers of Merkle Tree, including leaves and root.
   * @return {Buffer[]}
   * @example
   *```js
   *const layers = tree.getLayersFlat()
   *```
   */
  getLayersFlat ():Buffer[] {
    const layers: any[] = [Buffer.from([0])]
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const item = this.layers[i]
      if (Array.isArray(item)) {
        for (let j = 0; j < item.length; j++) {
          layers.push(item[j])
        }
      } else {
        layers.push(item)
      }
    }

    return layers
  }

  /**
   * getHexLayersFlat
   * @desc Returns single flat array of all layers of Merkle Tree, including leaves and root as hex string.
   * @return {String[]}
   * @example
   *```js
   *const layers = tree.getHexLayersFlat()
   *```
   */
  getHexLayersFlat ():string[] {
    return this.getLayersFlat().map(layer => this.bufferToHex(layer))
  }

  /**
   * getLayerCount
   * @desc Returns the total number of layers.
   * @return {number}
   * @example
   *```js
   *const count = tree.getLayerCount()
   *```
   */
  getLayerCount ():number {
    return this.layers.length
  }

  /**
   * getRoot
   * @desc Returns the Merkle root hash as a Buffer.
   * @return {Buffer}
   * @example
   *```js
   *const root = tree.getRoot()
   *```
   */
  getRoot ():Buffer {
    if (this.layers.length === 0) {
      return Buffer.from([])
    }

    return this.layers[this.layers.length - 1][0] || Buffer.from([])
  }

  /**
   * getHexRoot
   * @desc Returns the Merkle root hash as a hex string.
   * @return {String}
   * @example
   *```js
   *const root = tree.getHexRoot()
   *```
   */
  getHexRoot ():string {
    return this.bufferToHex(this.getRoot())
  }

  /**
   * getProof
   * @desc Returns the proof for a target leaf.
   * @param {Buffer} leaf - Target leaf
   * @param {Number} [index] - Target leaf index in leaves array.
   * Use if there are leaves containing duplicate data in order to distinguish it.
   * @return {Object[]} - Array of objects containing a position property of type string
   * with values of 'left' or 'right' and a data property of type Buffer.
   * @example
   * ```js
   *const proof = tree.getProof(leaves[2])
   *```
   *
   * @example
   *```js
   *const leaves = ['a', 'b', 'a'].map(value => keccak(value))
   *const tree = new MerkleTree(leaves, keccak)
   *const proof = tree.getProof(leaves[2], 2)
   *```
   */
  getProof (leaf: Buffer | string, index?: number):{position: 'left' | 'right', data: Buffer}[] {
    if (typeof leaf === 'undefined') {
      throw new Error('leaf is required')
    }
    leaf = this.bufferify(leaf)

    if (!Number.isInteger(index)) {
      index = -1

      const lookup = Buffer.isBuffer(leaf) ? this.getLeafLookup() : null
      let found: number | undefined
      if (lookup) {
        const key = leaf.toString('latin1')
        found = lookup.last.get(key)
        if (found === undefined) {
          found = lookup.first.get(key)
        }
      }

      if (lookup && found === undefined) {
        // not a leaf of this tree
      } else if (found !== undefined && Buffer.isBuffer(this.leaves[found]) && this.leaves[found].equals(leaf as Buffer)) {
        index = found
      } else {
        for (let i = 0; i < this.leaves.length; i++) {
          if (Buffer.compare(leaf, this.leaves[i]) === 0) {
            index = i
          }
        }
      }
    }

    if (index <= -1) {
      return []
    }

    return this.getProofAtIndex(index)
  }

  // The proof for the leaf at `index`: the node beside each node on the way
  // from that leaf to the root.
  // `items`, when given, holds the proof items already made for each layer,
  // so the proofs of many leaves share them.
  private getProofAtIndex (index: number, items?: any[][]): {position: 'left' | 'right', data: Buffer}[] {
    const proof = []
    const pairedLeafCount = this.pairedLeafCount(this.leaves.length)
    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i]
      if (i === 0 && index >= pairedLeafCount) {
        // In a complete tree the last leaves move up one layer without a pair.
        index = pairedLeafCount / 2 + (index - pairedLeafCount)
        continue
      }

      const isRightNode = index % 2
      // A Bitcoin tree hashes a lonely node with itself, and the proof holds
      // that node. A duplicateOdd tree does the same hash, but its proof has
      // no item for it: the proof starts from the hash of the node with itself.
      const isPairedWithItself = this.isBitcoinTree && index === layer.length - 1 && i < this.layers.length - 1
      const pairIndex = isRightNode ? index - 1 : isPairedWithItself ? index : index + 1

      if (pairIndex < layer.length) {
        let item = items && items[i] && items[i][pairIndex]
        if (!item) {
          item = {
            position: isRightNode ? 'left' : 'right',
            data: layer[pairIndex]
          }
          if (items) {
            if (!items[i]) {
              items[i] = []
            }
            items[i][pairIndex] = item
          }
        }
        proof.push(item)
      }

      // set index to parent index
      index = (index / 2) | 0
    }

    return proof
  }

  /**
   * getHexProof
   * @desc Returns the proof for a target leaf as hex strings.
   * @param {Buffer} leaf - Target leaf
   * @param {Number} [index] - Target leaf index in leaves array.
   * Use if there are leaves containing duplicate data in order to distinguish it.
   * @return {String[]} - Proof array as hex strings.
   * @example
   * ```js
   *const proof = tree.getHexProof(leaves[2])
   *```
   */
  getHexProof (leaf: Buffer | string, index?: number):string[] {
    return this.getProof(leaf, index).map(item => this.bufferToHex(item.data))
  }

  /**
   * getProofs
   * @desc Returns the proofs for all leaves.
   * @return {Object[]} - Array of objects containing a position property of type string
   * with values of 'left' or 'right' and a data property of type Buffer for all leaves.
   * @example
   * ```js
   *const proofs = tree.getProofs()
   *```
   *
   * @example
   *```js
   *const leaves = ['a', 'b', 'a'].map(value => keccak(value))
   *const tree = new MerkleTree(leaves, keccak)
   *const proofs = tree.getProofs()
   *```
   */
  getProofs ():any[] {
    const proofs = []
    const items: any[][] = []
    for (let index = 0; index < this.leaves.length; index++) {
      proofs.push(this.getProofAtIndex(index, items))
    }

    return proofs
  }

  /**
   * getProofsDFS
   * @desc Get all proofs through single traverse
   * @param {Number} currentLayer - Current layer index in traverse.
   * @param {Number} index - Current tarvese node index in traverse.
   * @param {Object[]} proof - Proof chain for single leaf.
   * @param {Object[]} proofs - Proofs for all leaves
   * @example
   * ```js
   *const layers = tree.getLayers()
   *const index = 0;
   *let proof = [];
   *let proofs = [];
   *const proof = tree.getProofsDFS(layers, index, proof, proofs)
   *```
   */
  getProofsDFS (currentLayer, index, proof, proofs):any[] {
    const isRightNode = index % 2
    if (currentLayer === -1) {
      if (!isRightNode) proofs.push([...proof].reverse())
      return
    }
    if (index >= this.layers[currentLayer].length) return

    const layer = this.layers[currentLayer]
    const pairIndex = isRightNode ? index - 1 : index + 1

    let pushed = false
    if (pairIndex < layer.length) {
      pushed = true
      proof.push({
        position: isRightNode ? 'left' : 'right',
        data: layer[pairIndex]
      })
    }

    const leftchildIndex = index * 2
    const rightchildIndex = index * 2 + 1

    this.getProofsDFS(currentLayer - 1, leftchildIndex, proof, proofs)
    this.getProofsDFS(currentLayer - 1, rightchildIndex, proof, proofs)

    if (pushed) proof.splice(proof.length - 1, 1)
  }

  /**
   * getHexProofs
   * @desc Returns the proofs for all leaves as hex strings.
   * @return {String[]} - Proofs array as hex strings.
   * @example
   * ```js
   *const proofs = tree.getHexProofs()
   *```
   */
  getHexProofs ():string[] {
    return this.getProofs().map(proof => proof.map(item => this.bufferToHex(item.data)))
  }

  /**
  * getPositionalHexProof
  * @desc Returns the proof for a target leaf as hex strings and the position in binary (left == 0).
  * @param {Buffer} leaf - Target leaf
  * @param {Number} [index] - Target leaf index in leaves array.
  * Use if there are leaves containing duplicate data in order to distinguish it.
  * @return {(string | number)[][]} - Proof array as hex strings. position at index 0
  * @example
  * ```js
  *const proof = tree.getPositionalHexProof(leaves[2])
  *```
  */
  getPositionalHexProof (leaf: Buffer | string, index?: number): (string | number)[][] {
    return this.getProof(leaf, index).map(item => {
      return [
        item.position === 'left' ? 0 : 1,
        this.bufferToHex(item.data)
      ]
    })
  }

  /**
   * marshalProof
   * @desc Returns proof array as JSON string.
   * @param {String[]|Object[]} proof - Merkle tree proof array
   * @return {String} - Proof array as JSON string.
   * @example
   * ```js
   *const jsonStr = MerkleTree.marshalProof(proof)
   *```
   */
  static marshalProof (proof: any[]):string {
    const json = proof.map(item => {
      if (typeof item === 'string') {
        return item
      }

      if (Buffer.isBuffer(item)) {
        return MerkleTree.bufferToHex(item)
      }

      return {
        position: item.position,
        data: MerkleTree.bufferToHex(item.data)
      }
    })

    return JSON.stringify(json, null, 2)
  }

  /**
   * unmarshalProof
   * @desc Returns the proof for a target leaf as a list of Buffers.
   * @param {String|Object} - Merkle tree leaves
   * @return {String|Object} - Marshalled proof
   * @example
   * ```js
   *const proof = MerkleTree.unmarshalProof(jsonStr)
   *```
   */
  static unmarshalProof (jsonStr: string | object):any[] {
    let parsed :any = null
    if (typeof jsonStr === 'string') {
      parsed = JSON.parse(jsonStr)
    } else if (jsonStr instanceof Object) {
      parsed = jsonStr
    } else {
      throw new Error('Expected type of string or object')
    }

    if (!parsed) {
      return []
    }

    if (!Array.isArray(parsed)) {
      throw new Error('Expected JSON string to be array')
    }

    return parsed.map(item => {
      if (typeof item === 'string') {
        return MerkleTree.bufferify(item)
      } else if (item instanceof Object) {
        return {
          position: item.position,
          data: MerkleTree.bufferify(item.data)
        }
      } else {
        throw new Error('Expected item to be of type string or object')
      }
    })
  }

  static marshalTree (tree: MerkleTree):string {
    const root = tree.getHexRoot()
    const leaves = tree.leaves.map(leaf => MerkleTree.bufferToHex(leaf))
    const layers = tree.getHexLayers()
    const options = tree.getOptions()

    return JSON.stringify({
      options,
      root,
      layers,
      leaves
    }, null, 2)
  }

  static unmarshalTree (jsonStr: string | object, hashFn = SHA256, options: Options = {}):MerkleTree {
    let parsed :any = null
    if (typeof jsonStr === 'string') {
      parsed = JSON.parse(jsonStr)
    } else if (jsonStr instanceof Object) {
      parsed = jsonStr
    } else {
      throw new Error('Expected type of string or object')
    }

    if (!parsed) {
      throw new Error('could not parse json')
    }

    options = Object.assign({}, parsed.options || {}, options)

    // The stored leaves are already hashed, and already hold the fill values.
    const tree = new MerkleTree(parsed.leaves, hashFn, Object.assign({}, options, { hashLeaves: false }))
    tree.hashLeaves = !!options.hashLeaves
    return tree
  }

  /**
   * getProofIndices
   * @desc Returns the proof indices for given tree indices.
   * @param {Number[]} treeIndices - Tree indices
   * @param {Number} depth - Tree depth; number of layers.
   * @return {Number[]} - Proof indices
   * @example
   * ```js
   *const proofIndices = tree.getProofIndices([2,5,6], 4)
   *console.log(proofIndices) // [ 23, 20, 19, 8, 3 ]
   *```
   */
  getProofIndices (treeIndices: number[], depth: number):number[] {
    const leafCount = 2 ** depth
    let maximalIndices :any = new Set()
    for (const index of treeIndices) {
      let x = leafCount + index
      while (x > 1) {
        maximalIndices.add(x ^ 1)
        x = (x / 2) | 0
      }
    }

    const a = treeIndices.map(index => leafCount + index)
    const b = Array.from(maximalIndices).sort((a: any, b: any) => a - b).reverse()
    maximalIndices = a.concat(b as any)

    const redundantIndices = new Set()
    const proof = []

    for (let index of maximalIndices) {
      if (!redundantIndices.has(index)) {
        proof.push(index)
        while (index > 1) {
          redundantIndices.add(index)
          if (!redundantIndices.has(index as number ^ 1)) break
          index = (index as number / 2) | 0
        }
      }
    }

    const treeIndexSet = new Set(treeIndices)
    return proof.filter(index => {
      return !treeIndexSet.has(index - leafCount)
    })
  }

  private getProofIndicesForUnevenTree (sortedLeafIndices: number[], leavesCount: number): number[][] {
    const depth = Math.ceil(Math.log2(leavesCount))
    const unevenLayers :any[] = []
    for (let index = 0; index < depth; index++) {
      const unevenLayer = leavesCount % 2 !== 0
      if (unevenLayer) {
        unevenLayers.push({ index, leavesCount })
      }
      leavesCount = Math.ceil(leavesCount / 2)
    }

    const proofIndices: number[][] = []

    let layerNodes: any[] = sortedLeafIndices
    for (let layerIndex = 0; layerIndex < depth; layerIndex++) {
      const siblingIndices = layerNodes.map((index: any) => {
        if (index % 2 === 0) {
          return index + 1
        }
        return index - 1
      })
      const layerNodeSet = new Set(layerNodes)
      let proofNodeIndices = siblingIndices.filter((index: any) => !layerNodeSet.has(index))
      const unevenLayer = unevenLayers.find(({ index }) => index === layerIndex)
      if (unevenLayer && layerNodeSet.has(unevenLayer.leavesCount - 1)) {
        proofNodeIndices = proofNodeIndices.slice(0, -1)
      }

      proofIndices.push(proofNodeIndices)
      layerNodes = [...new Set(layerNodes.map((index: any) => {
        if (index % 2 === 0) {
          return index / 2
        }

        if (index % 2 === 0) {
          return (index + 1) / 2
        }

        return (index - 1) / 2
      }))]
    }

    return proofIndices
  }

  /**
   * getMultiProof
   * @desc Returns the multiproof for given tree indices.
   * @param {Number[]} indices - Tree indices.
   * @return {Buffer[]} - Multiproofs
   * @example
   * ```js
   *const indices = [2, 5, 6]
   *const proof = tree.getMultiProof(indices)
   *```
   */
  getMultiProof (tree?: any[], indices?: any[]):Buffer[] {
    if (!this.complete) {
      console.warn('Warning: For correct multiProofs it\'s strongly recommended to set complete: true')
    }

    if (!indices) {
      indices = tree
      tree = this.getLayersFlat()
    }

    const isUneven = this.isUnevenTree()
    if (isUneven) {
      if (indices.every(Number.isInteger)) {
        return this.getMultiProofForUnevenTree(indices)
      }
    }

    if (!indices.every(Number.isInteger)) {
      let els = indices
      if (this.sortPairs) {
        els = els.sort(Buffer.compare)
      }

      let ids = els.map((el) => this.firstLeafIndexOf(el)).sort((a, b) => a === b ? 0 : a > b ? 1 : -1)
      if (!ids.every((idx) => idx !== -1)) {
        throw new Error('Element does not exist in Merkle tree')
      }

      const hashes = new Set()
      const proof = []
      let nextIds = []

      for (let i = 0; i < this.layers.length; i++) {
        const layer = this.layers[i]
        for (let j = 0; j < ids.length; j++) {
          const idx = ids[j]
          const pairElement = this.getPairNode(layer, idx)

          hashes.add(layer[idx])
          if (pairElement) {
            proof.push(pairElement)
          }

          nextIds.push((idx / 2) | 0)
        }

        ids = [...new Set(nextIds)]
        nextIds = []
      }

      return proof.filter((value) => !hashes.has(value))
    }

    return this.getProofIndices(indices, Math.log2((tree.length / 2) | 0)).map(index => tree[index])
  }

  private getMultiProofForUnevenTree (tree?: any[], indices?: any[]):Buffer[] {
    if (!indices) {
      indices = tree
      tree = this.layers
    }

    let proofHashes : Buffer[] = []
    let currentLayerIndices: number[] = indices
    for (const treeLayer of tree) {
      const siblings: Buffer[] = []
      const currentLayerIndexSet = new Set(currentLayerIndices)
      for (const index of currentLayerIndices) {
        if (index % 2 === 0) {
          const idx = index + 1
          if (!currentLayerIndexSet.has(idx)) {
            if (treeLayer[idx]) {
              siblings.push(treeLayer[idx])
              continue
            }
          }
        }
        const idx = index - 1
        if (!currentLayerIndexSet.has(idx)) {
          if (treeLayer[idx]) {
            siblings.push(treeLayer[idx])
            continue
          }
        }
      }

      proofHashes = proofHashes.concat(siblings)
      const uniqueIndices = new Set<number>()

      for (const index of currentLayerIndices) {
        if (index % 2 === 0) {
          uniqueIndices.add(index / 2)
          continue
        }

        if (index % 2 === 0) {
          uniqueIndices.add((index + 1) / 2)
          continue
        }

        uniqueIndices.add((index - 1) / 2)
      }

      currentLayerIndices = Array.from(uniqueIndices)
    }

    return proofHashes
  }

  /**
   * getHexMultiProof
   * @desc Returns the multiproof for given tree indices as hex strings.
   * @param {Number[]} indices - Tree indices.
   * @return {String[]} - Multiproofs as hex strings.
   * @example
   * ```js
   *const indices = [2, 5, 6]
   *const proof = tree.getHexMultiProof(indices)
   *```
   */
  getHexMultiProof (tree: Buffer[] | string[], indices: number[]):string[] {
    return this.getMultiProof(tree, indices).map((x) => this.bufferToHex(x))
  }

  /**
   * getProofFlags
   * @desc Returns list of booleans where proofs should be used instead of hashing.
   * Proof flags are used in the Solidity multiproof verifiers.
   * @param {Number[]|Buffer[]} leaves
   * @param {Buffer[]} proofs
   * @return {Boolean[]} - Boolean flags
   * @example
   * ```js
   *const indices = [2, 5, 6]
   *const proof = tree.getMultiProof(indices)
   *const proofFlags = tree.getProofFlags(leaves, proof)
   *```
   */
  getProofFlags (leaves: any[], proofs: Buffer[] | string[]):boolean[] {
    if (!Array.isArray(leaves) || leaves.length <= 0) {
      throw new Error('Invalid Inputs!')
    }

    let ids : number[]
    if (leaves.every(Number.isInteger)) {
      ids = [...leaves].sort((a, b) => a === b ? 0 : a > b ? 1 : -1) // Indices where passed
    } else {
      ids = leaves.map((el) => this.firstLeafIndexOf(el)).sort((a, b) => a === b ? 0 : a > b ? 1 : -1)
    }

    if (!ids.every((idx: number) => idx !== -1)) {
      throw new Error('Element does not exist in Merkle tree')
    }

    const proofBufs: Buffer[] = (proofs as any[]).map(item => this.bufferify(item))

    // Same result as bufferArrayIncludes(proofBufs, node), with a Set of the
    // proof bytes when every proof item is a Buffer.
    const proofKeys = proofBufs.every(Buffer.isBuffer) ? new Set(proofBufs.map(item => item.toString('latin1'))) : null
    const proofIncludes = (node: any): boolean => {
      if (proofKeys && (node === null || node === undefined)) {
        return proofKeys.has('')
      }
      if (proofKeys && Buffer.isBuffer(node)) {
        return proofKeys.has(node.toString('latin1'))
      }
      return this.bufferArrayIncludes(proofBufs, node)
    }

    const tested = new Set()
    const flags = []
    for (let index = 0; index < this.layers.length; index++) {
      const layer = this.layers[index]
      ids = ids.reduce((ids, idx) => {
        const skipped = tested.has(layer[idx])
        if (!skipped) {
          const pairElement = this.getPairNode(layer, idx)
          const proofUsed = proofIncludes(layer[idx]) || proofIncludes(pairElement)
          pairElement && flags.push(!proofUsed)
          tested.add(layer[idx])
          tested.add(pairElement)
        }
        ids.push((idx / 2) | 0)
        return ids
      }, [])
    }

    return flags
  }

  /**
   * verify
   * @desc Returns true if the proof path (array of hashes) can connect the target node
   * to the Merkle root.
   * @param {Object[]} proof - Array of proof objects that should connect
   * target node to Merkle root.
   * @param {Buffer} targetNode - Target node Buffer
   * @param {Buffer} root - Merkle root Buffer
   * @return {Boolean}
   * @example
   *```js
   *const root = tree.getRoot()
   *const proof = tree.getProof(leaves[2])
   *const verified = tree.verify(proof, leaves[2], root)
   *```
   */
  verify (proof: any[], targetNode: Buffer | string, root: Buffer | string):boolean {
    let hash = this.bufferify(targetNode)
    root = this.bufferify(root)

    if (
      !Array.isArray(proof) ||
      !targetNode ||
      !root
    ) {
      return false
    }

    for (let i = 0; i < proof.length; i++) {
      const node = proof[i]
      let data: any = null
      let isLeftNode = null

      // case for when proof is hex values only
      if (typeof node === 'string') {
        data = this.bufferify(node)
        isLeftNode = true
      } else if (Array.isArray(node)) {
        isLeftNode = (node[0] === 0)
        data = this.bufferify(node[1])
      } else if (Buffer.isBuffer(node)) {
        data = node
        isLeftNode = true
      } else if (node instanceof Object) {
        data = this.bufferify(node.data)
        isLeftNode = (node.position === 'left')
      } else {
        throw new Error('Expected node to be of type string or object')
      }

      const buffers: any[] = []

      if (this.isBitcoinTree) {
        buffers.push(reverse(hash))

        buffers[isLeftNode ? 'unshift' : 'push'](reverse(data))
        if (this.sortPairs) {
          buffers.sort(Buffer.compare)
        }

        hash = this.hashFn(this.concatenator(buffers))
        hash = reverse(this.hashFn(hash))
      } else {
        if (this.sortPairs) {
          if (Buffer.compare(hash, data) === -1) {
            buffers.push(hash, data)
            hash = this.hashFn(this.concatenator(buffers))
          } else {
            buffers.push(data, hash)
            hash = this.hashFn(this.concatenator(buffers))
          }
        } else {
          buffers.push(hash)
          buffers[isLeftNode ? 'unshift' : 'push'](data)
          hash = this.hashFn(this.concatenator(buffers))
        }
      }
    }

    return Buffer.compare(hash, root) === 0
  }

  /**
   * verifyMultiProof
   * @desc Returns true if the multiproofs can connect the leaves to the Merkle root.
   * @param {Buffer} root - Merkle tree root
   * @param {Number[]} proofIndices - Leave indices for proof
   * @param {Buffer[]} proofLeaves - Leaf values at indices for proof
   * @param {Number} leavesCount - Count of original leaves
   * @param {Buffer[]} proof - Multiproofs given indices
   * @return {Boolean}
   * @example
   *```js
   *const leaves = tree.getLeaves()
   *const root = tree.getRoot()
   *const treeFlat = tree.getLayersFlat()
   *const leavesCount = leaves.length
   *const proofIndices = [2, 5, 6]
   *const proofLeaves = proofIndices.map(i => leaves[i])
   *const proof = tree.getMultiProof(treeFlat, indices)
   *const verified = tree.verifyMultiProof(root, proofIndices, proofLeaves, leavesCount, proof)
   *```
   */
  verifyMultiProof (root: Buffer | string, proofIndices: number[], proofLeaves: Buffer[] | string[], leavesCount: number, proof: Buffer[] | string[]):boolean {
    if (!this.isValidMultiProofInput(proofIndices, proofLeaves, leavesCount, proof)) {
      return false
    }

    const isUneven = this.isUnevenTree()
    if (isUneven) {
      // TODO: combine these functions and simplify
      return this.verifyMultiProofForUnevenTree(root, proofIndices, proofLeaves, leavesCount, proof)
    }

    const depth = Math.ceil(Math.log2(leavesCount))
    root = this.bufferify(root)
    proofLeaves = (proofLeaves as any[]).map(leaf => this.bufferify(leaf))
    proof = (proof as any[]).map(leaf => this.bufferify(leaf))

    const tree = {}
    for (const [index, leaf] of this.zip(proofIndices, proofLeaves)) {
      tree[(2 ** depth) + index] = leaf
    }
    for (const [index, proofitem] of this.zip(this.getProofIndices(proofIndices, depth), proof)) {
      tree[index] = proofitem
    }
    let indexqueue = Object.keys(tree).map(value => +value).sort((a, b) => a - b)

    // The loop below computes a parent again each time one of its children is
    // visited. When every node is a Buffer at a plain tree index, each parent
    // is computed once instead, from the deepest level up. Both give every
    // node that has two children the hash of the final value of those children.
    // If the proof supplies a node and also both of its children, the loop
    // below hashes the supplied value before it replaces it, so that case is
    // left to the loop.
    if (indexqueue.every(index => Number.isInteger(index) && index >= 0 && index <= 0x7fffffff && Buffer.isBuffer(tree[index]))) {
      const nodes = new Map<number, Buffer>()
      const levels: number[][] = []
      for (const index of indexqueue) {
        nodes.set(index, tree[index])
        if (index >= 2) {
          const level = 31 - Math.clz32(index)
          if (!levels[level]) {
            levels[level] = []
          }
          levels[level].push(index)
        }
      }

      let replacesSuppliedNode = false
      for (let level = levels.length - 1; level >= 1 && !replacesSuppliedNode; level--) {
        const indices = levels[level]
        if (!indices) {
          continue
        }

        for (const index of indices) {
          if (index % 2 === 0 && nodes.has(index + 1)) {
            const parent = index >> 1
            if (nodes.has(parent)) {
              replacesSuppliedNode = true
              break
            }

            let pair = [nodes.get(index), nodes.get(index + 1)]
            if (this.sortPairs) {
              pair = pair.sort(Buffer.compare)
            }

            if (parent >= 2) {
              if (!levels[level - 1]) {
                levels[level - 1] = []
              }
              levels[level - 1].push(parent)
            }
            nodes.set(parent, this.hashFn(this.concatenator(pair)))
          }
        }
      }

      if (!replacesSuppliedNode) {
        return !proofIndices.length || (nodes.has(1) && nodes.get(1).equals(root as Buffer))
      }
    }

    indexqueue = indexqueue.slice(0, indexqueue.length - 1)
    let i = 0
    while (i < indexqueue.length) {
      const index = indexqueue[i]
      if (index >= 2 && ({}).hasOwnProperty.call(tree, index ^ 1)) {
        let pair = [tree[index - (index % 2)], tree[index - (index % 2) + 1]]
        if (this.sortPairs) {
          pair = pair.sort(Buffer.compare)
        }

        const hash = pair[1] ? this.hashFn(this.concatenator(pair)) : pair[0]
        tree[(index / 2) | 0] = hash
        indexqueue.push((index / 2) | 0)
      }
      i += 1
    }
    return !proofIndices.length || (({}).hasOwnProperty.call(tree, 1) && tree[1].equals(root))
  }

  // A multiproof names each leaf once, by an index inside the tree. Indices
  // outside the tree, or given twice, let a proof put a node above a leaf and
  // replace it.
  private isValidMultiProofInput (indices: any, leaves: any, leavesCount: any, proof: any): boolean {
    if (!Array.isArray(indices) || !Array.isArray(leaves) || !Array.isArray(proof)) {
      return false
    }

    if (!Number.isInteger(leavesCount) || leavesCount < 1 || indices.length < 1 || indices.length !== leaves.length) {
      return false
    }

    const seen = new Set<number>()
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 0 || index >= leavesCount || seen.has(index)) {
        return false
      }
      seen.add(index)
    }

    return true
  }

  verifyMultiProofWithFlags (
    root: Buffer | string,
    leaves: TLeaf[],
    proofs: Buffer[] | string[],
    proofFlag: boolean[]
  ) {
    root = this.bufferify(root) as Buffer
    leaves = leaves.map(this.bufferify) as Buffer[]
    proofs = (proofs as any[]).map(this.bufferify) as Buffer[]
    const leavesLen = leaves.length
    const totalHashes = proofFlag.length

    // Every hash uses up two values and makes one, and only the root is left
    // at the end. Without this check, leaves or proof items can go unused.
    if (!Array.isArray(proofFlag) || leavesLen + proofs.length !== totalHashes + 1) {
      return false
    }

    if (totalHashes === 0) {
      const only: any = leavesLen > 0 ? leaves[0] : proofs[0]
      return Buffer.isBuffer(only) && Buffer.isBuffer(root) && only.equals(root)
    }

    // formal/MerkleQueues.tla follows this loop. With the checks here, every
    // leaf is hashed, and every hash but the last goes into a later hash.
    const hashes : Buffer[] = []
    let leafPos = 0
    let hashPos = 0
    let proofPos = 0
    for (let i = 0; i < totalHashes; i++) {
      let bufA: Buffer
      if (!proofFlag[i]) {
        if (proofPos >= proofs.length) {
          return false
        }
        bufA = proofs[proofPos++] as Buffer
      } else if (leafPos < leavesLen) {
        bufA = leaves[leafPos++]
      } else {
        // only a hash that is already computed can be used
        if (hashPos >= i) {
          return false
        }
        bufA = hashes[hashPos++]
      }

      let bufB: Buffer
      if (leafPos < leavesLen) {
        bufB = leaves[leafPos++]
      } else {
        if (hashPos >= i) {
          return false
        }
        bufB = hashes[hashPos++]
      }

      const buffers = [bufA, bufB].sort(Buffer.compare)
      hashes[i] = this.hashFn(this.concatenator(buffers))
    }

    if (proofPos !== proofs.length) {
      return false
    }

    return Buffer.compare(hashes[totalHashes - 1], root) === 0
  }

  private verifyMultiProofForUnevenTree (root: Buffer | string, indices: number[], leaves: Buffer[] | string[], leavesCount: number, proof: Buffer[] | string[]):boolean {
    root = this.bufferify(root)
    leaves = (leaves as any[]).map(leaf => this.bufferify(leaf))
    proof = (proof as any[]).map(leaf => this.bufferify(leaf))

    const computedRoot = this.calculateRootForUnevenTree(indices, leaves, leavesCount, proof)
    return root.equals(computedRoot)
  }

  /**
   * getDepth
   * @desc Returns the tree depth (number of layers)
   * @return {Number}
   * @example
   *```js
   *const depth = tree.getDepth()
   *```
   */
  getDepth ():number {
    return this.layers.length - 1
  }

  /**
   * getLayersAsObject
   * @desc Returns the layers as nested objects instead of an array.
   * @example
   *```js
   *const layersObj = tree.getLayersAsObject()
   *```
   */
  getLayersAsObject ():any {
    const layers: any[] = this.layers.map((layer: any) => layer.map((value: any) => this.bufferToHex(value, false)))
    // `objs` is a queue. `head` is the index of its first item.
    const objs = []
    let head = 0
    for (let i = 0; i < layers.length; i++) {
      const arr = []
      for (let j = 0; j < layers[i].length; j++) {
        const obj = { [layers[i][j]]: null }
        if (head < objs.length) {
          obj[layers[i][j]] = {}
          const a = objs[head++]
          const akey = Object.keys(a)[0]
          obj[layers[i][j]][akey] = a[akey]
          if (head < objs.length) {
            const b = objs[head++]
            const bkey = Object.keys(b)[0]
            obj[layers[i][j]][bkey] = b[bkey]
          }
        }

        arr.push(obj)
      }

      for (let j = 0; j < arr.length; j++) {
        objs.push(arr[j])
      }
    }

    return objs[head]
  }

  /**
   * verify
   * @desc Returns true if the proof path (array of hashes) can connect the target node
   * to the Merkle root.
   * @param {Object[]} proof - Array of proof objects that should connect
   * target node to Merkle root.
   * @param {Buffer} targetNode - Target node Buffer
   * @param {Buffer} root - Merkle root Buffer
   * @param {Function} hashFunction - Hash function for hashing leaves and nodes
   * @param {Object} options - Additional options
   * @return {Boolean}
   * @example
   *```js
   *const verified = MerkleTree.verify(proof, leaf, root, sha256, options)
   *```
   */
  static verify (proof: any[], targetNode: Buffer | string, root: Buffer | string, hashFn = SHA256, options: Options = {}):boolean {
    const tree = new MerkleTree([], hashFn, options)
    return tree.verify(proof, targetNode, root)
  }

  /**
   * getMultiProof
   * @desc Returns the multiproof for given tree indices.
   * @param {Buffer[]} tree - Tree as a flat array.
   * @param {Number[]} indices - Tree indices.
   * @return {Buffer[]} - Multiproofs
   *
   *@example
   * ```js
   *const flatTree = tree.getLayersFlat()
   *const indices = [2, 5, 6]
   *const proof = MerkleTree.getMultiProof(flatTree, indices)
   *```
   */
  static getMultiProof (tree: Buffer[] | string[], indices: number[]):Buffer[] {
    const t = new MerkleTree([])
    return t.getMultiProof(tree, indices)
  }

  /**
   * resetTree
   * @desc Resets the tree by clearing the leaves and layers.
   * @example
   *```js
   *tree.resetTree()
   *```
   */
  resetTree ():void {
    this.leaves = []
    this.layers = []
    this.leafLookup = null
    this.arraysShared = false
    this.layersComplete = false
    this.unfilledLeafCount = 0
  }

  /**
   * getPairNode
   * @desc Returns the node at the index for given layer.
   * @param {Buffer[]} layer - Tree layer
   * @param {Number} index - Index at layer.
   * @return {Buffer} - Node
   *
   *@example
   * ```js
   *const node = tree.getPairNode(layer, index)
   *```
   */
  private getPairNode (layer: Buffer[], idx: number):Buffer | null {
    const pairIdx = idx % 2 === 0 ? idx + 1 : idx - 1

    if (pairIdx < layer.length) {
      return layer[pairIdx]
    } else {
      return null
    }
  }

  /**
   * toTreeString
   * @desc Returns a visual representation of the merkle tree as a string.
   * @return {String}
   * @example
   *```js
   *console.log(tree.toTreeString())
   *```
   */
  protected toTreeString ():string {
    const obj = this.getLayersAsObject()
    return treeify.asTree(obj, true)
  }

  /**
   * toString
   * @desc Returns a visual representation of the merkle tree as a string.
   * @example
   *```js
   *console.log(tree.toString())
   *```
   */
  toString ():string {
    return this.toTreeString()
  }

  isUnevenTree (treeLayers?: any[]) {
    const depth = treeLayers?.length || this.getDepth()
    return !this.isPowOf2(depth)
  }

  private isPowOf2 (v: number) {
    return v && !(v & (v - 1))
  }

  isValidLeafIndex (idx: number): boolean {
    return Number.isInteger(idx) && idx >= 0 && idx < this.getLeafCount()
  }

  private calculateRootForUnevenTree (leafIndices: number[], leafHashes: any[], totalLeavesCount: number, proofHashes: any[]) {
    const leafTuples = this.zip(leafIndices, leafHashes).sort(([indexA], [indexB]) => indexA - indexB)
    const leafTupleIndices = leafTuples.map(([index]) => index)
    const proofIndices = this.getProofIndicesForUnevenTree(leafTupleIndices, totalLeavesCount)

    let nextSliceStart = 0
    const proofTuplesByLayers :any[] = []
    for (let i = 0; i < proofIndices.length; i++) {
      const indices = proofIndices[i]
      const sliceStart = nextSliceStart
      nextSliceStart += indices.length
      proofTuplesByLayers[i] = this.zip(indices, proofHashes.slice(sliceStart, nextSliceStart))
    }

    const tree = [leafTuples]
    for (let layerIndex = 0; layerIndex < proofTuplesByLayers.length; layerIndex++) {
      const currentLayer = proofTuplesByLayers[layerIndex].concat(tree[layerIndex]).sort(([indexA], [indexB]) => indexA - indexB)
        .map(([, hash]) => hash)

      const s = tree[layerIndex].map(([layerIndex]) => layerIndex)
      const parentIndices = [...new Set(s.map((index: any) => {
        if (index % 2 === 0) {
          return index / 2
        }

        if (index % 2 === 0) {
          return (index + 1) / 2
        }

        return (index - 1) / 2
      }))]

      const parentLayer: any[] = []
      for (let i = 0; i < parentIndices.length; i++) {
        const parentNodeTreeIndex = parentIndices[i]
        const bufA = currentLayer[i * 2]
        const bufB = currentLayer[i * 2 + 1]
        const hash = bufB ? this.hashFn(this.concatenator([bufA, bufB])) : bufA
        parentLayer.push([parentNodeTreeIndex, hash])
      }

      tree.push(parentLayer)
    }

    return tree[tree.length - 1][0][1]
  }
}

if (typeof window !== 'undefined') {
  ;(window as any).MerkleTree = MerkleTree
}

export default MerkleTree
