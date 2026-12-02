(function() {
  var style = getComputedStyle(document.documentElement);
  var accent = style.getPropertyValue('--accent').trim();
  var accent2 = style.getPropertyValue('--accent2').trim();
  var ink = style.getPropertyValue('--ink').trim();
  var muted = style.getPropertyValue('--muted').trim();
  var rule = style.getPropertyValue('--rule').trim();
  var bg2 = style.getPropertyValue('--bg2').trim();

  // --- 图1：渠道能力雷达图 ---
  var radarEl = document.getElementById('chart-radar');
  if (radarEl) {
    var radar = echarts.init(radarEl, null, { renderer: 'svg' });
    radar.setOption({
      animation: false,
      tooltip: { appendToBody: true },
      legend: {
        data: ['Edge TTS', '阿里云百炼', '腾讯云', '火山引擎'],
        bottom: 0,
        textStyle: { color: muted, fontSize: 12 }
      },
      color: [accent2, accent, '#e11d48', '#f59e0b'],
      radar: {
        indicator: [
          { name: '成本优势', max: 5 },
          { name: '实时流式', max: 5 },
          { name: '方言覆盖', max: 5 },
          { name: '音色数量', max: 5 },
          { name: '声音复刻', max: 5 },
          { name: '接入便利', max: 5 }
        ],
        axisName: { color: ink, fontSize: 12 },
        splitLine: { lineStyle: { color: rule } },
        splitArea: { areaStyle: { color: [bg2, '#fff'] } },
        axisLine: { lineStyle: { color: rule } }
      },
      series: [{
        type: 'radar',
        data: [
          { value: [5, 4, 3, 3, 1, 5], name: 'Edge TTS' },
          { value: [3, 5, 4, 5, 5, 3], name: '阿里云百炼' },
          { value: [3, 5, 4, 4, 4, 3], name: '腾讯云' },
          { value: [3, 4, 4, 4, 4, 3], name: '火山引擎' }
        ],
        areaStyle: { opacity: 0.08 },
        lineStyle: { width: 2 }
      }]
    });
    window.addEventListener('resize', function() { radar.resize(); });
  }

  // --- 图2：每万字符成本对比 ---
  var costEl = document.getElementById('chart-cost');
  if (costEl) {
    var cost = echarts.init(costEl, null, { renderer: 'svg' });
    cost.setOption({
      animation: false,
      tooltip: { appendToBody: true, trigger: 'axis' },
      grid: { left: 50, right: 20, top: 30, bottom: 40 },
      xAxis: {
        type: 'category',
        data: ['Edge TTS', '阿里云百炼(示意)', '腾讯云'],
        axisLabel: { color: muted, fontSize: 12 },
        axisLine: { lineStyle: { color: rule } }
      },
      yAxis: {
        type: 'value',
        name: '元 / 万字符',
        nameTextStyle: { color: muted },
        axisLabel: { color: muted },
        splitLine: { lineStyle: { color: rule } }
      },
      series: [{
        type: 'bar',
        data: [
          { value: 0, itemStyle: { color: accent2 } },
          { value: 3, itemStyle: { color: accent } },
          { value: 3.5, itemStyle: { color: '#e11d48' } }
        ],
        barWidth: '45%',
        label: { show: true, position: 'top', color: ink, fontWeight: 700,
          formatter: function(p){ return p.value === 0 ? '免费' : p.value + ' 元'; } }
      }]
    });
    window.addEventListener('resize', function() { cost.resize(); });
  }
})();
