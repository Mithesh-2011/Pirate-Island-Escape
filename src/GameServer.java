import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.eclipse.jetty.server.Server;
import org.eclipse.jetty.servlet.ServletContextHandler;
import org.eclipse.jetty.servlet.ServletHolder;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public class GameServer {
    private final int port;
    private Server server;

    public GameServer(int port) {
        this.port = port;
    }

    public void start() throws Exception {
        server = new Server(port);
        ServletContextHandler context = new ServletContextHandler(ServletContextHandler.NO_SESSIONS);
        context.setContextPath("/");
        context.addServlet(new ServletHolder(new StaticFileServlet()), "/");
        context.addServlet(new ServletHolder(new HealthServlet()), "/health");
        context.addServlet(new ServletHolder(new GameTemplateServlet()), "/api/template");
        server.setHandler(context);
        server.start();
    }

    private class HealthServlet extends HttpServlet {
        @Override
        protected void doGet(HttpServletRequest request, HttpServletResponse response)
                throws IOException {
            byte[] body = "ok".getBytes(StandardCharsets.UTF_8);
            response.setContentType("text/plain; charset=UTF-8");
            response.setContentLength(body.length);
            response.getOutputStream().write(body);
        }
    }

    private class StaticFileServlet extends HttpServlet {
        @Override
        protected void doGet(HttpServletRequest request, HttpServletResponse response)
                throws IOException {
            String path = request.getRequestURI();
            File file;
            String contentType;
            if ("/Screenshot_2026-11-25_at_6.07.46_PM-removebg-preview.png".equals(path)) {
                file = findFile("Screenshot_2026-11-25_at_6.07.46_PM-removebg-preview.png");
                contentType = "image/png";
            } else if ("/game-engine.js".equals(path)) {
                file = findFile("web/game-engine.js");
                contentType = "text/javascript; charset=UTF-8";
            } else if ("/".equals(path)) {
                file = findFile("web/index.html");
                contentType = "text/html; charset=UTF-8";
            } else {
                response.sendError(HttpServletResponse.SC_NOT_FOUND);
                return;
            }
            if (!file.isFile()) {
                response.sendError(HttpServletResponse.SC_NOT_FOUND, "Missing " + path);
                return;
            }
            byte[] bytes = readAllBytes(file);
            response.setContentType(contentType);
            response.setContentLength(bytes.length);
            response.getOutputStream().write(bytes);
        }
    }

    private class GameTemplateServlet extends HttpServlet {
        @Override
        protected void doPost(HttpServletRequest request, HttpServletResponse response)
                throws IOException {
            String body = readBody(request);
            String difficulty = extractJsonString(body, "difficulty", "Normal");
            String callsign = extractJsonString(body, "callsign", "Monkey D. Luffy");
            GameEngine game = new GameEngine();
            game.resetGame(difficulty, callsign);
            sendJson(response, HttpServletResponse.SC_OK, game.toJsonSnapshot());
        }
    }

    private String readBody(HttpServletRequest request) throws IOException {
        try (InputStream input = request.getInputStream();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
            }
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private void sendJson(HttpServletResponse response, int status, String json)
            throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        response.setContentType("application/json; charset=UTF-8");
        response.setHeader("Cache-Control", "no-store");
        response.setStatus(status);
        response.setContentLength(bytes.length);
        response.getOutputStream().write(bytes);
    }

    private String extractJsonString(String json, String key, String fallback) {
        int start = json.indexOf("\"" + key + "\"");
        if (start < 0) return fallback;
        int colon = json.indexOf(':', start + key.length() + 2);
        if (colon < 0) return fallback;
        start = colon + 1;
        while (start < json.length() && Character.isWhitespace(json.charAt(start))) start++;
        if (start >= json.length() || json.charAt(start) != '"') return fallback;
        StringBuilder value = new StringBuilder();
        boolean escaped = false;
        for (int i = start + 1; i < json.length(); i++) {
            char current = json.charAt(i);
            if (escaped) {
                value.append(current == 'n' ? '\n' : current == 'r' ? '\r' : current);
                escaped = false;
            } else if (current == '\\') {
                escaped = true;
            } else if (current == '"') {
                return value.toString();
            } else {
                value.append(current);
            }
        }
        return fallback;
    }

    private File findFile(String path) {
        File file = new File(path);
        if (!file.exists()) file = new File("../" + path);
        return file;
    }

    private byte[] readAllBytes(File file) throws IOException {
        try (FileInputStream input = new FileInputStream(file);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }
}
