import 'package:flutter/material.dart';

typedef DrawCommand = Map<String, dynamic>;

// Give the Stack bounded dimensions equal to the engine's logical viewport.
Widget chartLayers(List<DrawCommand> commands) => Stack(
  fit: StackFit.expand,
  children: [
    for (final layer in ['base', 'overlay'])
      RepaintBoundary(child: CustomPaint(painter: ChartPainter(
        commands.where((c) => c['layer'] == layer).toList(growable: false),
      ))),
  ],
);

class ChartPainter extends CustomPainter {
  final List<DrawCommand> commands;
  ChartPainter(this.commands);

  @override
  void paint(Canvas canvas, Size size) {
    final brush = Paint();
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    for (final c in commands) {
      double n(String k) => (c[k] as num).toDouble();
      final point = Offset(n('x'), n('y'));
      brush.color = Color(c['color'] as int);
      brush.style = PaintingStyle.fill;
      switch (c['kind']) {
        case 'line':
          brush.style = PaintingStyle.stroke;
          brush.strokeWidth = n('width');
          canvas.drawLine(point, Offset(n('x2'), n('y2')), brush);
          break;
        case 'rect':
          final rect = point & Size(n('w'), n('h'));
          canvas.drawRRect(RRect.fromRectAndRadius(
            rect, Radius.circular(n('radius'))), brush);
          break;
        case 'circle':
          canvas.drawCircle(point, n('radius'), brush);
          break;
        case 'text':
          assert(c['baseline'] == 'middle');
          final text = TextPainter(
            text: TextSpan(text: c['text'] as String, style: TextStyle(
              fontFamily: 'monospace', fontSize: n('size'), color: brush.color,
            )),
            textDirection: TextDirection.ltr,
          )..layout();
          final dx = c['align'] == 'right' ? text.width
              : c['align'] == 'center' ? text.width / 2 : 0.0;
          text.paint(canvas, point - Offset(dx, text.height / 2));
          text.dispose();
          break;
      }
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(ChartPainter old) => old.commands != commands;
}
