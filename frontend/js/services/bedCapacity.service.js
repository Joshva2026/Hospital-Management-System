(function () {
  'use strict';

  angular.module('hmsApp').factory('BedCapacityService', [function () {
    // PostgreSQL aggregate counts may be numeric strings. Invalid or missing
    // values are unknown, not zero. Maintenance never enters usable capacity.
    function count(value) {
      if (typeof value !== 'number' && typeof value !== 'string') return null;
      if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null;
      var numeric = Number(value);
      return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
    }

    function fromCounts(occupied, available) {
      var occ = count(occupied);
      var free = count(available);
      var usable = occ !== null && free !== null && Number.isSafeInteger(occ + free) ? occ + free : null;
      var hasRate = usable !== null && usable > 0;
      return {
        occupied: occ,
        available: free,
        usable: usable,
        hasRate: hasRate,
        rate: hasRate ? occ / usable * 100 : null,
      };
    }

    function fromSummary(summary) {
      summary = summary || {};
      return fromCounts(summary.occupied_beds, summary.available_beds);
    }

    return { count: count, fromCounts: fromCounts, fromSummary: fromSummary };
  }]);
})();
