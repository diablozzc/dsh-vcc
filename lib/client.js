// dsh-vcc — thin client half (M0).
// Static hint only; no state panel until M2.
// Client module table: only 'react' + builtins (React/ctx/host/styles/console) are available.
// Do NOT require('cordis') — it is not in the browser module table.
window.__ModuleLoader__.load({
  id: 'dsh-vcc',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    function Hint() {
      return h('span', {
        'aria-hidden': true,
        style: { display: 'inline-block', fontSize: 12, opacity: 0.7 },
        title: 'dsh-vcc: /dsh-vcc to compact, vcc_recall to search history',
      }, 'VCC');
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'dsh-vcc-hint',
            order: 5,
          }, Hint),
        );
      },
    };
  },
});
