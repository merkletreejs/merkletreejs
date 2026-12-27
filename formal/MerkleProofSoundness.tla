------------------------ MODULE MerkleProofSoundness ------------------------
(***************************************************************************)
(* Soundness of MerkleTree.verify, for trees of any size.                  *)
(*                                                                         *)
(* A tree is a set of nodes. Each internal node is the hash of its left    *)
(* and right child. The theorems say: if verify accepts a proof for a      *)
(* target, the target is a node of the tree and each proof item is the     *)
(* real sibling on the way from the target to the root.                    *)
(*                                                                         *)
(* The theorems need two properties of the hash function:                  *)
(*   - it has no collisions (HashInjective, SortedHashInjective), and      *)
(*   - a leaf is never equal to the hash of a pair (LeavesAreNotHashes).   *)
(* merkletreejs does not enforce the second one. A caller gets it by       *)
(* hashing leaves in a different way from pairs, for example by hashing    *)
(* each leaf twice, as OpenZeppelin's StandardMerkleTree does.             *)
(***************************************************************************)
EXTENDS Naturals, NaturalsInduction, TLAPS

CONSTANTS
  Hash(_, _),        \* hash of an ordered pair of nodes
  SortedHash(_, _),  \* hash of a pair with the sortPairs option
  Nodes,             \* every node of the tree
  Internal,          \* the nodes that have children
  Left(_), Right(_), \* the children of an internal node
  Root

IsHash(v) == \E a, b : v = Hash(a, b)
IsSortedHash(v) == \E a, b : v = SortedHash(a, b)

ASSUME HashInjective ==
  \A a, b, c, d : Hash(a, b) = Hash(c, d) => a = c /\ b = d

\* sortPairs orders the pair before hashing, so the hash is the same for
\* both orders and for no other pair.
ASSUME SortedHashInjective ==
  \A a, b, c, d : SortedHash(a, b) = SortedHash(c, d) =>
                    (a = c /\ b = d) \/ (a = d /\ b = c)

ASSUME TreeShape ==
  /\ Root \in Nodes
  /\ Internal \subseteq Nodes
  /\ \A p \in Internal : Left(p) \in Nodes /\ Right(p) \in Nodes

-----------------------------------------------------------------------------
(***************************************************************************)
(* Trees without sortPairs. verify starts from the target and combines it  *)
(* with one proof item at a time. cur[0] is the target, cur[k] the value   *)
(* after k items, and verify accepts when the last value is the root.      *)
(***************************************************************************)
Step(value, item) ==
  IF item.position = "left" THEN Hash(item.data, value)
                            ELSE Hash(value, item.data)

IsRealStep(below, item, above) ==
  /\ above \in Internal
  /\ item.position = "left" => Left(above) = item.data /\ Right(above) = below
  /\ item.position # "left" => Left(above) = below /\ Right(above) = item.data

THEOREM VerifySound ==
  ASSUME \A p \in Internal : p = Hash(Left(p), Right(p)),
         \A n \in Nodes \ Internal : ~IsHash(n),       \* LeavesAreNotHashes
         NEW m \in Nat, NEW proof, NEW cur,
         \A k \in 1..m : cur[k] = Step(cur[k-1], proof[k]),
         cur[m] = Root
  PROVE  /\ cur[0] \in Nodes
         /\ \A k \in 1..m : IsRealStep(cur[k-1], proof[k], cur[k])
<1> DEFINE InTree(k) == cur[k] \in Nodes
<1>1. \A k \in 1..m : InTree(k) => IsRealStep(cur[k-1], proof[k], cur[k]) /\ InTree(k-1)
  <2> SUFFICES ASSUME NEW k \in 1..m, cur[k] \in Nodes
               PROVE  IsRealStep(cur[k-1], proof[k], cur[k]) /\ cur[k-1] \in Nodes
    BY DEF InTree
  <2>1. cur[k] = Step(cur[k-1], proof[k])
    OBVIOUS
  <2>2. IsHash(cur[k])
    BY <2>1 DEF Step, IsHash
  <2>3. cur[k] \in Internal
    BY <2>2
  <2>4. cur[k] = Hash(Left(cur[k]), Right(cur[k]))
    BY <2>3
  <2>5. Left(cur[k]) \in Nodes /\ Right(cur[k]) \in Nodes
    BY <2>3, TreeShape
  <2>6. CASE proof[k].position = "left"
    <3>1. Hash(proof[k].data, cur[k-1]) = Hash(Left(cur[k]), Right(cur[k]))
      BY <2>1, <2>4, <2>6 DEF Step
    <3>2. Left(cur[k]) = proof[k].data /\ Right(cur[k]) = cur[k-1]
      BY <3>1, HashInjective
    <3> QED
      BY <2>3, <2>5, <2>6, <3>2 DEF IsRealStep
  <2>7. CASE proof[k].position # "left"
    <3>1. Hash(cur[k-1], proof[k].data) = Hash(Left(cur[k]), Right(cur[k]))
      BY <2>1, <2>4, <2>7 DEF Step
    <3>2. Left(cur[k]) = cur[k-1] /\ Right(cur[k]) = proof[k].data
      BY <3>1, HashInjective
    <3> QED
      BY <2>3, <2>5, <2>7, <3>2 DEF IsRealStep
  <2> QED
    BY <2>6, <2>7
<1>2. InTree(m)
  BY TreeShape
<1>3. \A j \in Nat : j <= m => InTree(m - j)
  <2> DEFINE P(j) == j <= m => InTree(m - j)
  <2>1. P(0)
    BY <1>2
  <2>2. \A j \in Nat : P(j) => P(j + 1)
    <3> SUFFICES ASSUME NEW j \in Nat, P(j), j + 1 <= m
                 PROVE  InTree(m - (j + 1))
      OBVIOUS
    <3>1. m - j \in 1..m /\ InTree(m - j)
      OBVIOUS
    <3>2. InTree((m - j) - 1)
      BY <3>1, <1>1
    <3>3. (m - j) - 1 = m - (j + 1)
      OBVIOUS
    <3> QED
      BY <3>2, <3>3
  <2> HIDE DEF P
  <2>3. \A j \in Nat : P(j)
    BY <2>1, <2>2, NatInduction
  <2> QED
    BY <2>3 DEF P
<1>4. \A k \in 0..m : InTree(k)
  <2> SUFFICES ASSUME NEW k \in 0..m PROVE InTree(k)
    OBVIOUS
  <2>1. m - k \in Nat /\ m - k <= m /\ m - (m - k) = k
    OBVIOUS
  <2> QED
    BY <2>1, <1>3
<1> QED
  BY <1>1, <1>4

-----------------------------------------------------------------------------
(***************************************************************************)
(* Trees with sortPairs. The position of a proof item is not used.         *)
(***************************************************************************)
IsRealSortedStep(below, data, above) ==
  /\ above \in Internal
  /\ \/ Left(above) = below /\ Right(above) = data
     \/ Left(above) = data /\ Right(above) = below

THEOREM SortedVerifySound ==
  ASSUME \A p \in Internal : p = SortedHash(Left(p), Right(p)),
         \A n \in Nodes \ Internal : ~IsSortedHash(n),  \* LeavesAreNotHashes
         NEW m \in Nat, NEW proof, NEW cur,
         \A k \in 1..m : cur[k] = SortedHash(cur[k-1], proof[k]),
         cur[m] = Root
  PROVE  /\ cur[0] \in Nodes
         /\ \A k \in 1..m : IsRealSortedStep(cur[k-1], proof[k], cur[k])
<1> DEFINE InTree(k) == cur[k] \in Nodes
<1>1. \A k \in 1..m : InTree(k) => IsRealSortedStep(cur[k-1], proof[k], cur[k]) /\ InTree(k-1)
  <2> SUFFICES ASSUME NEW k \in 1..m, cur[k] \in Nodes
               PROVE  IsRealSortedStep(cur[k-1], proof[k], cur[k]) /\ cur[k-1] \in Nodes
    BY DEF InTree
  <2>1. cur[k] = SortedHash(cur[k-1], proof[k])
    OBVIOUS
  <2>2. IsSortedHash(cur[k])
    BY <2>1 DEF IsSortedHash
  <2>3. cur[k] \in Internal
    BY <2>2
  <2>4. SortedHash(cur[k-1], proof[k]) = SortedHash(Left(cur[k]), Right(cur[k]))
    BY <2>1, <2>3
  <2>5. Left(cur[k]) \in Nodes /\ Right(cur[k]) \in Nodes
    BY <2>3, TreeShape
  <2>6. \/ cur[k-1] = Left(cur[k]) /\ proof[k] = Right(cur[k])
        \/ cur[k-1] = Right(cur[k]) /\ proof[k] = Left(cur[k])
    BY <2>4, SortedHashInjective
  <2> QED
    BY <2>3, <2>5, <2>6 DEF IsRealSortedStep
<1>2. InTree(m)
  BY TreeShape
<1>3. \A j \in Nat : j <= m => InTree(m - j)
  <2> DEFINE P(j) == j <= m => InTree(m - j)
  <2>1. P(0)
    BY <1>2
  <2>2. \A j \in Nat : P(j) => P(j + 1)
    <3> SUFFICES ASSUME NEW j \in Nat, P(j), j + 1 <= m
                 PROVE  InTree(m - (j + 1))
      OBVIOUS
    <3>1. m - j \in 1..m /\ InTree(m - j)
      OBVIOUS
    <3>2. InTree((m - j) - 1)
      BY <3>1, <1>1
    <3>3. (m - j) - 1 = m - (j + 1)
      OBVIOUS
    <3> QED
      BY <3>2, <3>3
  <2> HIDE DEF P
  <2>3. \A j \in Nat : P(j)
    BY <2>1, <2>2, NatInduction
  <2> QED
    BY <2>3 DEF P
<1>4. \A k \in 0..m : InTree(k)
  <2> SUFFICES ASSUME NEW k \in 0..m PROVE InTree(k)
    OBVIOUS
  <2>1. m - k \in Nat /\ m - k <= m /\ m - (m - k) = k
    OBVIOUS
  <2> QED
    BY <2>1, <1>3
<1> QED
  BY <1>1, <1>4
-----------------------------------------------------------------------------
(***************************************************************************)
(* Multiproofs with flags (verifyMultiProofWithFlags), with sortPairs.     *)
(*                                                                         *)
(* The verifier computes t hashes. Hash i combines two values a[i] and     *)
(* b[i]. Each value is a leaf, a proof item or an earlier hash. It accepts *)
(* when the last hash is the root.                                         *)
(*                                                                         *)
(* The verifier takes leaves and earlier hashes from queues, in order. Its *)
(* length checks make sure that every leaf is used by a hash, and that     *)
(* every hash but the last is used by a later hash. Those two facts are    *)
(* the assumptions LeavesAreUsed and HashesAreUsed here. MerkleQueues.tla  *)
(* checks with TLC that the queue code gives them.                         *)
(***************************************************************************)
THEOREM FlagsVerifySound ==
  ASSUME \A p \in Internal : p = SortedHash(Left(p), Right(p)),
         \A n \in Nodes \ Internal : ~IsSortedHash(n),  \* LeavesAreNotHashes
         NEW t \in Nat \ {0}, NEW a, NEW b, NEW h,
         NEW leafCount \in Nat, NEW leaves,
         \A i \in 0..(t-1) : h[i] = SortedHash(a[i], b[i]),
         h[t-1] = Root,
         \* HashesAreUsed
         \A i \in 0..(t-1) : i # t-1 => \E j \in (i+1)..(t-1) : h[i] = a[j] \/ h[i] = b[j],
         \* LeavesAreUsed
         \A l \in 1..leafCount : \E j \in 0..(t-1) : leaves[l] = a[j] \/ leaves[l] = b[j]
  PROVE  /\ \A l \in 1..leafCount : leaves[l] \in Nodes
         /\ \A i \in 0..(t-1) : IsRealSortedStep(a[i], b[i], h[i])
<1> DEFINE InTree(i) == h[i] \in Nodes
<1>1. \A j \in 0..(t-1) : InTree(j) =>
        IsRealSortedStep(a[j], b[j], h[j]) /\ a[j] \in Nodes /\ b[j] \in Nodes
  <2> SUFFICES ASSUME NEW j \in 0..(t-1), h[j] \in Nodes
               PROVE  IsRealSortedStep(a[j], b[j], h[j]) /\ a[j] \in Nodes /\ b[j] \in Nodes
    BY DEF InTree
  <2>1. h[j] = SortedHash(a[j], b[j])
    OBVIOUS
  <2>2. IsSortedHash(h[j])
    BY <2>1 DEF IsSortedHash
  <2>3. h[j] \in Internal
    BY <2>2
  <2>4. SortedHash(a[j], b[j]) = SortedHash(Left(h[j]), Right(h[j]))
    BY <2>1, <2>3
  <2>5. Left(h[j]) \in Nodes /\ Right(h[j]) \in Nodes
    BY <2>3, TreeShape
  <2>6. \/ a[j] = Left(h[j]) /\ b[j] = Right(h[j])
        \/ a[j] = Right(h[j]) /\ b[j] = Left(h[j])
    BY <2>4, SortedHashInjective
  <2> QED
    BY <2>3, <2>5, <2>6 DEF IsRealSortedStep
<1>2. \A d \in Nat : d <= t - 1 => InTree((t - 1) - d)
  \* R(d) holds the claim for every distance up to d from the last hash.
  <2> DEFINE R(d) == \A e \in 0..d : e <= t - 1 => InTree((t - 1) - e)
  <2>1. R(0)
    BY TreeShape
  <2>2. \A d \in Nat : R(d) => R(d + 1)
    <3> SUFFICES ASSUME NEW d \in Nat, R(d), d + 1 <= t - 1
                 PROVE  InTree((t - 1) - (d + 1))
      OBVIOUS
    <3> DEFINE i == (t - 1) - (d + 1)
    <3>1. i \in 0..(t-1) /\ i # t - 1
      OBVIOUS
    <3>2. PICK j \in (i+1)..(t-1) : h[i] = a[j] \/ h[i] = b[j]
      BY <3>1
    <3> DEFINE e == (t - 1) - j
    <3>3. e \in 0..d /\ e <= t - 1 /\ (t - 1) - e = j
      OBVIOUS
    <3>4. InTree(j)
      BY <3>3
    <3>5. j \in 0..(t-1)
      OBVIOUS
    <3>6. a[j] \in Nodes /\ b[j] \in Nodes
      BY <3>4, <3>5, <1>1
    <3> QED
      BY <3>2, <3>6
  <2> HIDE DEF R
  <2>3. \A d \in Nat : R(d)
    BY <2>1, <2>2, NatInduction
  <2> QED
    BY <2>3 DEF R
<1>3. \A i \in 0..(t-1) : InTree(i)
  <2> SUFFICES ASSUME NEW i \in 0..(t-1) PROVE InTree(i)
    OBVIOUS
  <2>1. (t - 1) - i \in Nat /\ (t - 1) - i <= t - 1 /\ (t - 1) - ((t - 1) - i) = i
    OBVIOUS
  <2> QED
    BY <2>1, <1>2
<1>4. \A l \in 1..leafCount : leaves[l] \in Nodes
  <2> SUFFICES ASSUME NEW l \in 1..leafCount PROVE leaves[l] \in Nodes
    OBVIOUS
  <2>1. PICK j \in 0..(t-1) : leaves[l] = a[j] \/ leaves[l] = b[j]
    OBVIOUS
  <2>2. a[j] \in Nodes /\ b[j] \in Nodes
    BY <1>1, <1>3
  <2> QED
    BY <2>1, <2>2
<1> QED
  BY <1>1, <1>3, <1>4
=============================================================================
