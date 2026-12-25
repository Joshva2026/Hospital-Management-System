(function () {
  'use strict';

  angular.module('hmsApp').controller('DashboardController', [
    '$scope', '$timeout', '$q', 'ApiService', 'ToastService', 'BedCapacityService',
    function ($scope, $timeout, $q, ApiService, ToastService, BedCapacityService) {
      $scope.summary = null;
      $scope.bedCapacity = BedCapacityService.fromCounts(null, null);
      $scope.loading = true;
      $scope.today = new Date();
      var hour = $scope.today.getHours();
      $scope.greetingKey = hour < 12 ? 'dash.morning' : (hour < 17 ? 'dash.afternoon' : 'dash.evening');
      $scope.selectedRange = 14;
      $scope.trends = {};
      $scope.wardStats = [];
      $scope.demographicsLegend = [];
      $scope.totalPatientsCount = 0;
      $scope.activity = [];

      // Empty chart states
      $scope.emptyCharts = {
        dailyTrend: false,
        admDis: false,
        typeDist: false,
        specDist: false,
        bedOcc: false,
      };

      var charts = {};
      // Increment on every range selection and teardown. Ignore stale results,
      // failures and pending render callbacks, not merely stale chart data.
      var requestGeneration = 0;

      function destroyCharts() {
        Object.keys(charts).forEach(function (k) {
          if (charts[k]) {
            charts[k].destroy();
            charts[k] = null;
          }
        });
      }

      function updateSummary(summary) {
        $scope.summary = summary || {};
        $scope.bedCapacity = BedCapacityService.fromSummary($scope.summary);
      }

      function renderBedDonut() {
        if (charts.bedDonut) charts.bedDonut.destroy();
        charts.bedDonut = null;
        var beds = $scope.bedCapacity;
        if (beds.hasRate) {
          charts.bedDonut = renderPieChart('chartBedDonut', ['Occupied', 'Available'], [beds.occupied, beds.available], ['#005bb5', '#cfe2fb']);
        }
      }

      // Helper: Format date strings/timestamps as "Nov 2"
      function formatDateLabel(val) {
        if (!val) return '';
        var d = new Date(val);
        if (isNaN(d.getTime())) {
          var parts = String(val).split(/[-T\s]/);
          if (parts.length >= 3) {
            d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
          }
        }
        if (isNaN(d.getTime())) return String(val);
        var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return months[d.getMonth()] + ' ' + d.getDate();
      }

      function calculateTrend(todayVal, yesterdayVal) {
        if (todayVal === undefined || yesterdayVal === undefined || yesterdayVal === null) return null;
        var diff = todayVal - yesterdayVal;
        var pct = yesterdayVal > 0 ? Math.round((Math.abs(diff) / yesterdayVal) * 100) : null;
        var label = (diff > 0 ? '+' : '') + diff;
        if (pct !== null) label += ' (' + (diff > 0 ? '+' : '') + (diff >= 0 ? pct : -pct) + '%)';
        return {
          diff: diff,
          direction: diff > 0 ? 'up' : (diff < 0 ? 'down' : 'neutral'),
          label: label,
        };
      }

      function renderLineChart(id, labels, datasets) {
        var ctx = document.getElementById(id);
        if (!ctx) return null;
        return new Chart(ctx, {
          type: 'line',
          data: { labels: labels, datasets: datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                display: datasets.length > 1,
                position: 'top',
                labels: { boxWidth: 12, font: { family: 'Inter', size: 12 } },
              },
            },
            scales: {
              y: {
                beginAtZero: true,
                ticks: {
                  precision: 0,
                  stepSize: 1,
                  font: { family: 'Inter', size: 11 },
                },
                grid: { color: 'rgba(0,0,0,0.05)' },
              },
              x: {
                ticks: { font: { family: 'Inter', size: 11 } },
                grid: { display: false },
              },
            },
          },
        });
      }

      function renderBarChart(id, labels, datasets, horizontal, extraPlugins, extraOptions) {
        var ctx = document.getElementById(id);
        if (!ctx) return null;

        var scales = {};
        if (horizontal) {
          scales = {
            x: {
              beginAtZero: true,
              ticks: { precision: 0, stepSize: 1, font: { family: 'Inter', size: 11 } },
              grid: { color: 'rgba(0,0,0,0.05)' },
            },
            y: {
              ticks: { font: { family: 'Inter', size: 11 } },
              grid: { display: false },
            },
          };
        } else {
          scales = {
            y: {
              beginAtZero: true,
              ticks: { precision: 0, stepSize: 1, font: { family: 'Inter', size: 11 } },
              grid: { color: 'rgba(0,0,0,0.05)' },
            },
            x: {
              ticks: { font: { family: 'Inter', size: 11 } },
              grid: { display: false },
            },
          };
        }

        var opts = {
          indexAxis: horizontal ? 'y' : 'x',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              display: datasets.length > 1,
              position: 'top',
              labels: { boxWidth: 12, font: { family: 'Inter', size: 12 } },
            },
          },
          scales: scales,
        };

        if (extraOptions) {
          if (extraOptions.layout) opts.layout = extraOptions.layout;
          if (extraOptions.scales) Object.assign(opts.scales, extraOptions.scales);
        }

        return new Chart(ctx, {
          type: 'bar',
          data: { labels: labels, datasets: datasets },
          options: opts,
          plugins: extraPlugins || [],
        });
      }

      function renderPieChart(id, labels, data, colors) {
        var ctx = document.getElementById(id);
        if (!ctx) return null;
        return new Chart(ctx, {
          type: 'doughnut',
          data: {
            labels: labels,
            datasets: [{
              data: data,
              backgroundColor: colors || ['#0d7c78', '#6366f1', '#10b981', '#f59e0b', '#ef4444'],
              borderWidth: 2,
              borderColor: '#ffffff',
            }],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            plugins: {
              legend: { display: false },
            },
          },
        });
      }

      // Small trend line without axes (KPI cards)
      function renderSpark(id, values, color) {
        var ctx = document.getElementById(id);
        if (!ctx || !values || !values.length) return null;
        return new Chart(ctx, {
          type: 'line',
          data: {
            labels: values.map(function (_, i) { return i; }),
            datasets: [{
              data: values,
              borderColor: color,
              backgroundColor: color + '22',
              fill: true,
              tension: 0.4,
              pointRadius: 0,
              borderWidth: 2,
            }],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            plugins: { legend: { display: false }, tooltip: { enabled: false } },
            scales: { x: { display: false }, y: { display: false } },
          },
        });
      }

      // Recent activity from the audit log (shown on the dashboard, failures leave it empty)
      function loadActivity() {
        ApiService.get('/audit-logs', { limit: 5 }).then(function (res) {
          $scope.activity = (res && res.data) || [];
        }).catch(function () {
          $scope.activity = [];
        });
      }

      $scope.setRange = function (range) {
        var generation = ++requestGeneration;
        $scope.selectedRange = range;
        if (range === 'Today') {
          $scope.loading = true;
          $scope.trends = {};
          ApiService.get('/dashboard/summary').then(function (res) {
            if (generation !== requestGeneration) return;
            updateSummary(res.data);
            $scope.loading = false;
            // Today also renders the same donut after the ng-if creates its canvas.
            $timeout(function () {
              if (generation !== requestGeneration) return;
              destroyCharts();
              renderBedDonut();
            }, 50);
          }).catch(function (err) {
            if (generation !== requestGeneration) return;
            $scope.bedCapacity = BedCapacityService.fromCounts(null, null);
            destroyCharts();
            ToastService.error(err.message || 'Failed to load summary.');
            $scope.loading = false;
          });
        } else {
          loadData(range, generation);
        }
      };

      function loadData(days, generation) {
        $scope.loading = true;
        $q.all([
          ApiService.get('/dashboard/summary'),
          ApiService.get('/dashboard/charts/daily-trend', { days: days }),
          ApiService.get('/dashboard/charts/admissions-vs-discharges', { days: days }),
          ApiService.get('/dashboard/charts/patient-type-distribution'),
          ApiService.get('/dashboard/charts/speciality-distribution'),
          ApiService.get('/dashboard/charts/bed-occupancy'),
        ]).then(function (results) {
          if (generation !== requestGeneration) return;
          updateSummary(results[0].data);
          var trend = results[1].data || [];
          var admDis = results[2].data || [];
          var typeDist = results[3].data || [];
          var specDist = results[4].data || [];
          var bedOcc = results[5].data || [];

          // Compute trend indicators vs yesterday
          if (trend.length >= 2) {
            var todayT = trend[trend.length - 1];
            var yestT = trend[trend.length - 2];
            $scope.trends.opd = calculateTrend(todayT.opd_visits, yestT.opd_visits);
            $scope.trends.patients = calculateTrend(todayT.registrations, yestT.registrations);
          } else {
            $scope.trends.opd = null;
            $scope.trends.patients = null;
          }

          if (admDis.length >= 2) {
            var todayAD = admDis[admDis.length - 1];
            var yestAD = admDis[admDis.length - 2];
            $scope.trends.admissions = calculateTrend(todayAD.admissions, yestAD.admissions);
            $scope.trends.discharges = calculateTrend(todayAD.discharges, yestAD.discharges);
          } else {
            $scope.trends.admissions = null;
            $scope.trends.discharges = null;
          }

          // Evaluate empty chart conditions
          var hasTrend = trend.some(function (d) {
            return (Number(d.registrations) || 0) > 0 || (Number(d.opd_visits) || 0) > 0;
          });
          $scope.emptyCharts.dailyTrend = !hasTrend;

          var hasAdmDis = admDis.some(function (d) {
            return (Number(d.admissions) || 0) > 0 || (Number(d.discharges) || 0) > 0;
          });
          $scope.emptyCharts.admDis = !hasAdmDis;

          var totalPatients = typeDist.reduce(function (sum, d) {
            return sum + (Number(d.count) || 0);
          }, 0);
          $scope.totalPatientsCount = totalPatients;
          $scope.emptyCharts.typeDist = totalPatients === 0;

          var demoPalette = ['#0d7c78', '#6366f1', '#10b981', '#f59e0b', '#ef4444'];
          $scope.demographicsLegend = typeDist.map(function (d, i) {
            var count = Number(d.count) || 0;
            var pct = totalPatients > 0 ? Math.round((count / totalPatients) * 100) : 0;
            return {
              label: d.patient_type || 'General',
              count: count,
              pct: pct,
              color: demoPalette[i % demoPalette.length],
            };
          });

          // Sorted top 8 specialities
          var sortedSpec = (specDist || []).slice().sort(function (a, b) {
            return (Number(b.visit_count) || 0) - (Number(a.visit_count) || 0);
          }).slice(0, 8);

          var hasSpec = sortedSpec.some(function (d) {
            return (Number(d.visit_count) || 0) > 0;
          });
          $scope.emptyCharts.specDist = !hasSpec;

          // Ward rates use the same usable-bed denominator as the summary.
          // Maintenance remains a separate category in the per-ward bar chart.
          $scope.wardStats = bedOcc.map(function (w) {
            var beds = BedCapacityService.fromCounts(w.occupied, w.available);
            var maint = BedCapacityService.count(w.maintenance);
            var rate = beds.rate;
            return {
              ward_name: w.ward_name,
              occupied: beds.occupied,
              available: beds.available,
              maintenance: maint,
              usable: beds.usable,
              hasRate: beds.hasRate,
              rate: rate,
              colorClass: !beds.hasRate ? 'bg-secondary' : (rate >= 100 ? 'bg-danger' : (rate >= 80 ? 'bg-warning' : 'bg-success')),
            };
          });
          $scope.emptyCharts.bedOcc = !$scope.wardStats.some(function (w) {
            return w.occupied > 0 || w.available > 0 || w.maintenance > 0;
          });

          $scope.loading = false;

          $timeout(function () {
            if (generation !== requestGeneration) return;
            destroyCharts();

            // 1. Daily Trend
            if (!$scope.emptyCharts.dailyTrend) {
              charts.trend = renderLineChart('chartDailyTrend',
                trend.map(function (d) { return formatDateLabel(d.date); }),
                [
                  {
                    label: 'Registrations',
                    data: trend.map(function (d) { return Number(d.registrations) || 0; }),
                    borderColor: '#0d7c78',
                    backgroundColor: 'rgba(13, 124, 120, 0.12)',
                    tension: 0.3,
                    fill: true,
                  },
                  {
                    label: 'OPD Visits',
                    data: trend.map(function (d) { return Number(d.opd_visits) || 0; }),
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16, 185, 129, 0.1)',
                    tension: 0.3,
                    fill: true,
                  },
                ]);
            }

            // 2. Admissions vs Discharges (Flow Analytics)
            if (!$scope.emptyCharts.admDis) {
              charts.admDis = renderBarChart('chartAdmDis',
                admDis.map(function (d) { return formatDateLabel(d.date); }),
                [
                  {
                    label: 'Admissions',
                    data: admDis.map(function (d) { return Number(d.admissions) || 0; }),
                    backgroundColor: '#0d7c78',
                    borderRadius: 4,
                  },
                  {
                    label: 'Discharges',
                    data: admDis.map(function (d) { return Number(d.discharges) || 0; }),
                    backgroundColor: '#10b981',
                    borderRadius: 4,
                  },
                ],
                false);
            }

            // 3. Patient Demographics Donut
            if (!$scope.emptyCharts.typeDist) {
              charts.typeDist = renderPieChart('chartTypeDist',
                typeDist.map(function (d) { return d.patient_type; }),
                typeDist.map(function (d) { return Number(d.count) || 0; }),
                demoPalette);
            }

            // 4. Speciality Insights (Horizontal bars with value labels at bar end)
            if (!$scope.emptyCharts.specDist) {
              var barValuePlugin = {
                id: 'barValueLabels',
                afterDatasetsDraw: function (chart) {
                  var ctx = chart.ctx;
                  chart.data.datasets.forEach(function (dataset, i) {
                    var meta = chart.getDatasetMeta(i);
                    if (!meta || !meta.data) return;
                    meta.data.forEach(function (bar, index) {
                      var val = dataset.data[index];
                      if (val !== undefined && val !== null) {
                        ctx.save();
                        ctx.font = '600 12px Inter, sans-serif';
                        ctx.fillStyle = '#64748b';
                        ctx.textBaseline = 'middle';
                        var text = val + (val === 1 ? ' visit' : ' visits');
                        ctx.fillText(text, bar.x + 6, bar.y);
                        ctx.restore();
                      }
                    });
                  });
                },
              };

              var maxSpecVal = Math.max.apply(null, sortedSpec.map(function (d) { return Number(d.visit_count) || 0; }));
              var specXMax = Math.ceil((maxSpecVal || 1) * 1.35);

              charts.specDist = renderBarChart('chartSpecDist',
                sortedSpec.map(function (d) { return d.speciality_name; }),
                [{
                  label: 'Visits',
                  data: sortedSpec.map(function (d) { return Number(d.visit_count) || 0; }),
                  backgroundColor: '#0d7c78',
                  borderRadius: 6,
                }],
                true,
                [barValuePlugin],
                {
                  layout: { padding: { right: 55 } },
                  scales: {
                    x: {
                      beginAtZero: true,
                      max: specXMax,
                      ticks: { precision: 0, stepSize: 1, font: { family: 'Inter', size: 11 } },
                      grid: { color: 'rgba(0,0,0,0.05)' },
                    },
                  },
                });
            }

            // 5. Ward Bed Occupancy Breakdown Chart
            if (!$scope.emptyCharts.bedOcc) {
              charts.bedOcc = renderBarChart('chartBedOcc',
                $scope.wardStats.map(function (d) { return d.ward_name; }),
                [
                  { label: 'Occupied', data: $scope.wardStats.map(function (d) { return d.occupied; }), backgroundColor: '#ef4444', borderRadius: 4 },
                  { label: 'Available', data: $scope.wardStats.map(function (d) { return d.available; }), backgroundColor: '#10b981', borderRadius: 4 },
                  { label: 'Maintenance', data: $scope.wardStats.map(function (d) { return d.maintenance; }), backgroundColor: '#f59e0b', borderRadius: 4 },
                ],
                true);
            }
            // Headline sparklines (patients and OPD trends)
            charts.sparkPatients = renderSpark('sparkPatients', trend.map(function (x) { return Number(x.registrations) || 0; }), '#005bb5');
            charts.sparkOpd = renderSpark('sparkOpd', trend.map(function (x) { return Number(x.opd_visits) || 0; }), '#10b981');

            // Bed occupancy donut
            renderBedDonut();
          }, 50);
        }).catch(function (err) {
          if (generation !== requestGeneration) return;
          $scope.bedCapacity = BedCapacityService.fromCounts(null, null);
          $scope.wardStats = [];
          $scope.emptyCharts.bedOcc = true;
          destroyCharts();
          ToastService.error(err.message || 'Failed to load dashboard.');
          $scope.loading = false;
        });
      }

      // Initial load
      $scope.setRange($scope.selectedRange);
      loadActivity();

      $scope.$on('$destroy', function () {
        ++requestGeneration;
        destroyCharts();
      });
    },
  ]);
})();
