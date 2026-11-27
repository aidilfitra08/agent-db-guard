import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * agent-db-guard — Multi-Engine JDBC Fallback Runner (Java 11+)
 * Supports MySQL/MariaDB, PostgreSQL, SQL Server, and Oracle with session-level read-only enforcement.
 */
public class ReadOnlyQuery {

    private static final int DEFAULT_MAX_ROWS = 200;

    private static final Pattern SHOW_CREATE_PATTERN = Pattern.compile(
        "^SHOW\\s+CREATE\\s+(TABLE|VIEW|PROCEDURE|FUNCTION|DATABASE|SCHEMA|TRIGGER|EVENT|INDEX|SEQUENCE|TYPE)\\s+[`\\w.\"\\[\\]-]+$",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern ALLOWED_READ_START = Pattern.compile(
        "^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|VALUES)\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern FORBIDDEN_IN_READ_ONLY = Pattern.compile(
        "\\b(DELETE|TRUNCATE|DROP|ALTER|INSERT|UPDATE|CREATE|RENAME|CALL|EXEC|EXECUTE|GRANT|REVOKE|INTO\\s+OUTFILE|INTO\\s+DUMPFILE|FOR\\s+UPDATE|FOR\\s+SHARE)\\b|\\bREPLACE\\s+INTO\\b",
        Pattern.CASE_INSENSITIVE
    );

    public static void main(String[] args) throws Exception {
        if (args.length < 1 || args[0].isBlank()) {
            System.err.println("Usage: ReadOnlyQuery <SQL_QUERY> [MAX_ROWS]");
            System.exit(1);
        }

        String rawSql = args[0].trim();
        int maxRows = args.length >= 2 ? Integer.parseInt(args[1]) : DEFAULT_MAX_ROWS;
        if (maxRows < 1 || maxRows > 1000) maxRows = DEFAULT_MAX_ROWS;

        String envRo = System.getenv("GUARD_SESSION_READ_ONLY");
        boolean enforceReadOnly = !"false".equalsIgnoreCase(envRo);

        if (enforceReadOnly) {
            String err = validateStrictlyReadOnly(rawSql);
            if (err != null) {
                System.err.println("BLOCKED BY READ-ONLY GUARD: " + err);
                System.exit(2);
            }
        }

        String rawUrl = System.getenv("GUARD_JDBC_URL");
        String user = System.getenv("GUARD_JDBC_USER");
        String pass = System.getenv("GUARD_JDBC_PASS");
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalStateException("GUARD_JDBC_URL is required.");
        }
        String safeUrl = appendSafeJdbcParams(rawUrl.trim());

        try (Connection conn = DriverManager.getConnection(safeUrl, user == null ? "" : user, pass == null ? "" : pass)) {
            if (enforceReadOnly) {
                conn.setReadOnly(true);
                applyEngineSessionReadOnly(conn, safeUrl);
            }
            try (Statement stmt = conn.createStatement()) {
                stmt.setMaxRows(maxRows);
                stmt.setQueryTimeout(15);
                boolean hasRs = stmt.execute(rawSql);
                if (hasRs) {
                    try (ResultSet rs = stmt.getResultSet()) {
                        printAsJson(rs, maxRows);
                    }
                } else {
                    System.out.println("{\"affectedRows\": " + stmt.getUpdateCount() + "}");
                }
            }
        }
    }

    static String validateStrictlyReadOnly(String rawSql) {
        String stripped = rawSql
            .replaceAll("/\\*[\\s\\S]*?\\*/", " ")
            .replaceAll("--[^\\r\\n]*", " ")
            .replaceAll("#[^\\r\\n]*", " ")
            .replaceAll("'(?:''|\\\\'|[^'])*'", "''")
            .replaceAll("\"(?:\"\"|\\\\\"|[^\"])*\"", "\"\"")
            .trim()
            .replaceAll("\\s+", " ")
            .replaceAll(";\\s*$", "");

        if (stripped.isEmpty()) return "Empty SQL query.";
        if (stripped.contains(";")) return "Multi-statement SQL queries are blocked.";
        if (SHOW_CREATE_PATTERN.matcher(stripped).matches()) return null;
        if (!ALLOWED_READ_START.matcher(stripped).find()) {
            return "Only SELECT, WITH, SHOW, DESCRIBE, DESC, EXPLAIN, and VALUES are allowed in read_only mode.";
        }
        if (FORBIDDEN_IN_READ_ONLY.matcher(stripped).find()) {
            return "Write, DDL, lock, or procedure execution keyword detected in read_only mode.";
        }
        return null;
    }

    static void applyEngineSessionReadOnly(Connection conn, String jdbcUrl) throws Exception {
        String lower = jdbcUrl.toLowerCase();
        try (Statement s = conn.createStatement()) {
            if (lower.startsWith("jdbc:mysql:") || lower.startsWith("jdbc:mariadb:")) {
                s.execute("SET SESSION TRANSACTION READ ONLY");
            } else if (lower.startsWith("jdbc:postgresql:")) {
                s.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
            } else if (lower.startsWith("jdbc:oracle:")) {
                conn.setAutoCommit(false);
                s.execute("SET TRANSACTION READ ONLY");
            }
        }
    }

    static String appendSafeJdbcParams(String url) {
        String lower = url.toLowerCase();
        if (lower.startsWith("jdbc:mysql:") || lower.startsWith("jdbc:mariadb:")) {
            String base = url.replaceAll("(?i)([?&])allowMultiQueries=[^&]*", "$1");
            String sep = base.contains("?") ? "&" : "?";
            return base + sep + "allowMultiQueries=false&connectTimeout=10000&socketTimeout=15000";
        }
        return url;
    }

    static void printAsJson(ResultSet rs, int maxRows) throws Exception {
        ResultSetMetaData meta = rs.getMetaData();
        int cols = meta.getColumnCount();
        List<String> names = new ArrayList<>(cols);
        for (int i = 1; i <= cols; i++) names.add(meta.getColumnLabel(i));

        StringBuilder sb = new StringBuilder("[\n");
        int count = 0;
        while (rs.next()) {
            if (count > 0) sb.append(",\n");
            sb.append("  {");
            for (int i = 1; i <= cols; i++) {
                if (i > 1) sb.append(", ");
                sb.append(jsonStr(names.get(i - 1))).append(": ");
                Object v = rs.getObject(i);
                sb.append(v == null ? "null" : jsonStr(String.valueOf(v)));
            }
            sb.append("}");
            count++;
        }
        sb.append("\n]\n");
        System.out.print(sb);
        if (count >= maxRows) System.err.println("(Result capped at " + maxRows + " rows)");
    }

    static String jsonStr(String s) {
        StringBuilder sb = new StringBuilder(s.length() + 2).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> sb.append(c < 0x20 ? String.format("\\u%04x", (int) c) : c);
            }
        }
        return sb.append('"').toString();
    }
}
