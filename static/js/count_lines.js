/*

Count lines before pattern

*/


exports.find_line_of_pattern = function(text, pattern, pattern_prev, pattern_next){

      /*
      Find the line index (from 1) of the given pattern with optional context.
      If pattern_prev and/or pattern_next are provided, use them to disambiguate:
      the first line holding the pattern with pattern_prev in the 3 lines above
      and pattern_next in the 3 lines below; else the first line holding the
      pattern; else the number of lines + 1.

      No log inside the loops: every server log is sent to all the open pages
      (Terminal of the debug panel), one log per line of a long file made the
      switch to text mode slow.
      */

      // Helper function to strip HTML tags for matching
      function stripHtmlTags(str) {
          return str.replace(/<[^>]*>/g, '');
      }

      function holds(index, part) {
          return stripHtmlTags(astring[index]).indexOf(part) !== -1;
      }

      var astring = text.split('\n')
      var pattern_trimmed = pattern.trim()
      var prev = (pattern_prev && pattern_prev.trim() !== '') ? pattern_prev.trim() : null;
      var next = (pattern_next && pattern_next.trim() !== '') ? pattern_next.trim() : null;

      var first = -1;
      for (var i = 0; i < astring.length; i++) {
          if (!holds(i, pattern_trimmed)) continue;
          if (first === -1) first = i;
          if (!prev && !next) break;
          var ok = true;
          if (prev) {
              ok = false;
              for (var j = Math.max(0, i - 3); j < i; j++) {
                  if (holds(j, prev)) { ok = true; break; }
              }
          }
          if (ok && next) {
              ok = false;
              for (var k = i + 1; k < Math.min(astring.length, i + 4); k++) {
                  if (holds(k, next)) { ok = true; break; }
              }
          }
          if (ok) {
              console.log('[count_lines] pattern found with its context at line', i + 1);
              return i + 1;
          }
      }

      var line_number = first === -1 ? astring.length + 1 : first + 1;
      console.log('[count_lines] pattern ' + (first === -1 ? 'not found' : 'found') + ', line', line_number,
                  (prev || next) ? '(context not found)' : '(no context)');
      return line_number

}
