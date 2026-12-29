---------------------------- MODULE MerkleQueues ----------------------------
(***************************************************************************)
(* The queues of MerkleTree.verifyMultiProofWithFlags.                     *)
(*                                                                         *)
(* FlagsVerifySound in MerkleProofSoundness.tla assumes that every leaf is *)
(* used by a hash, and that every hash but the last is used by a later     *)
(* hash. This module follows the verifier's code and lets TLC check, for   *)
(* every input up to MaxLeaves leaves and MaxProof proof items, that an    *)
(* accepted run has both properties.                                       *)
(*                                                                         *)
(* Positions count from 0, as in the code. A source names where a value    *)
(* came from: <<"leaf", k>>, <<"proof", k>> or <<"hash", k>>.              *)
(***************************************************************************)
EXTENDS Naturals, Sequences, TLC

CONSTANTS MaxLeaves, MaxProof

RECURSIVE BoolSeqs(_)
BoolSeqs(n) ==
  IF n = 0 THEN {<<>>}
  ELSE {Append(s, flag) : s \in BoolSeqs(n - 1), flag \in BOOLEAN}

Start == [leafPos |-> 0, hashPos |-> 0, proofPos |-> 0, ok |-> TRUE, uses |-> <<>>]

\* Takes the next leaf, or the next earlier hash when the leaves are used up.
\* In a @@ b the fields of a win, so the new src replaces an old one.
\* The hash that is being computed, number i, is not an earlier hash.
FromQueues(leafCount, i, s) ==
  IF s.leafPos < leafCount
    THEN [src |-> <<"leaf", s.leafPos>>] @@ [s EXCEPT !.leafPos = @ + 1]
    ELSE [src |-> <<"hash", s.hashPos>>] @@ [s EXCEPT !.hashPos = @ + 1, !.ok = @ /\ s.hashPos < i]

FromProof(proofCount, s) ==
  [src |-> <<"proof", s.proofPos>>] @@ [s EXCEPT !.proofPos = @ + 1, !.ok = @ /\ s.proofPos < proofCount]

\* One pass of the loop: computes hash number i.
Step(leafCount, proofCount, flags, s) ==
  LET i == Len(s.uses)
      first == IF flags[i + 1] THEN FromQueues(leafCount, i, s) ELSE FromProof(proofCount, s)
      second == FromQueues(leafCount, i, first)
  IN  [leafPos |-> second.leafPos, hashPos |-> second.hashPos, proofPos |-> second.proofPos,
       ok |-> second.ok, uses |-> Append(s.uses, <<first.src, second.src>>)]

RECURSIVE Run(_, _, _, _)
Run(leafCount, proofCount, flags, s) ==
  IF Len(s.uses) = Len(flags) THEN s
  ELSE Run(leafCount, proofCount, flags, Step(leafCount, proofCount, flags, s))

\* The checks the code makes besides comparing the last hash with the root.
Accepts(leafCount, proofCount, flags) ==
  /\ Len(flags) > 0
  /\ leafCount + proofCount = Len(flags) + 1
  /\ LET end == Run(leafCount, proofCount, flags, Start)
     IN  end.ok /\ end.proofPos = proofCount

UsedBy(uses, src, j) == uses[j + 1][1] = src \/ uses[j + 1][2] = src

LeavesAreUsed(leafCount, uses) ==
  \A l \in 0..(leafCount - 1) : \E j \in 0..(Len(uses) - 1) : UsedBy(uses, <<"leaf", l>>, j)

HashesAreUsed(uses) ==
  \A i \in 0..(Len(uses) - 2) : \E j \in (i + 1)..(Len(uses) - 1) : UsedBy(uses, <<"hash", i>>, j)

ProofIsUsed(proofCount, uses) ==
  \A p \in 0..(proofCount - 1) : \E j \in 0..(Len(uses) - 1) : UsedBy(uses, <<"proof", p>>, j)

Inputs ==
  {<<leafCount, proofCount, flags>> :
     leafCount \in 0..MaxLeaves, proofCount \in 0..MaxProof,
     flags \in UNION {BoolSeqs(n) : n \in 1..(MaxLeaves + MaxProof - 1)}}

ASSUME AcceptedRunsUseEveryValue ==
  \A input \in Inputs :
    LET leafCount == input[1]
        proofCount == input[2]
        flags == input[3]
    IN  Accepts(leafCount, proofCount, flags) =>
          LET uses == Run(leafCount, proofCount, flags, Start).uses
          IN  /\ LeavesAreUsed(leafCount, uses)
              /\ HashesAreUsed(uses)
              /\ ProofIsUsed(proofCount, uses)

\* Some input is accepted, so the check above is not empty.
ASSUME SomeRunIsAccepted ==
  \E input \in Inputs : Accepts(input[1], input[2], input[3])
=============================================================================
