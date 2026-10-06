// G0 negative fixture: a loose end (compiles with a warning, dead-ends at runtime).
// The loose knot is deliberately NOT last, so validateDraft (which rejects a
// file whose final line goes nowhere) passes it and the walker must find it.
-> start
=== start ===
A fork in the road.
* [Left] -> left
* [Right] -> right
=== right ===
The road simply stops here.
=== left ===
A quiet field. #ending:field
-> END
