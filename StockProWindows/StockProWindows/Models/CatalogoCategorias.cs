namespace StockProWindows.Models;

public static class CatalogoCategorias
{
    public static IReadOnlyList<string> Todas { get; } =
    [
        "Vasos Desechables",
        "Vasos Térmicos y Café",
        "Vasos PET, Copas y Shots",
        "Platos Desechables",
        "Platos Hondos y Pozoleros",
        "Charolas y Biodegradables",
        "Cubiertos y Popotes",
        "Palillos, Brochetas y Agitadores",
        "Contenedores Bisagra (Unicel / Plástico)",
        "Contenedores Herméticos y Domos",
        "Salseros y Aderezos",
        "Moldes y Charolas de Aluminio",
        "Bolsas Camiseta y en Rollo",
        "Bolsas para Basura",
        "Bolsas Celofán, Kraft y Dulceros",
        "Papel Aluminio",
        "Papel Encerado y Antigrasa",
        "Vitafilm y Playo Adherible",
        "Servilletas Taqueras y Económicas",
        "Servilletas de Mesa y Banquete",
        "Servitoallas y Papel Higiénico",
        "Manteles y Cubremanteles",
        "Globos y Decoración de Fiestas",
        "Velas, Piñatas y Cotillón",
        "Repostería y Bases para Pastel",
        "Abarrotes y General"
    ];

    public static string MapearDesdeInternet(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return "Abarrotes y General";

        string lower = raw.ToLowerInvariant();
        if (lower.Contains("cup") || lower.Contains("vaso") || lower.Contains("tumbler"))
            return "Vasos Desechables";
        if (lower.Contains("plate") || lower.Contains("plato"))
            return "Platos Desechables";
        if (lower.Contains("cutlery") || lower.Contains("fork") || lower.Contains("spoon") || lower.Contains("straw") || lower.Contains("cubierto"))
            return "Cubiertos y Popotes";
        if (lower.Contains("foil") || lower.Contains("aluminio"))
            return "Papel Aluminio";
        if (lower.Contains("wax") || lower.Contains("parchment") || lower.Contains("encerado"))
            return "Papel Encerado y Antigrasa";
        if (lower.Contains("wrap") || lower.Contains("cling") || lower.Contains("film"))
            return "Vitafilm y Playo Adherible";
        if (lower.Contains("napkin") || lower.Contains("servilleta"))
            return "Servilletas de Mesa y Banquete";
        if (lower.Contains("towel") || lower.Contains("tissue") || lower.Contains("toilet"))
            return "Servitoallas y Papel Higiénico";
        if (lower.Contains("trash") || lower.Contains("garbage"))
            return "Bolsas para Basura";
        if (lower.Contains("bag") || lower.Contains("bolsa"))
            return "Bolsas Camiseta y en Rollo";
        if (lower.Contains("container") || lower.Contains("box") || lower.Contains("clamshell"))
            return "Contenedores Herméticos y Domos";
        if (lower.Contains("balloon") || lower.Contains("party") || lower.Contains("fiesta") || lower.Contains("decor"))
            return "Globos y Decoración de Fiestas";
        if (lower.Contains("candle") || lower.Contains("vela") || lower.Contains("piñata"))
            return "Velas, Piñatas y Cotillón";
        if (lower.Contains("tablecloth") || lower.Contains("mantel"))
            return "Manteles y Cubremanteles";
        if (lower.Contains("baking") || lower.Contains("cake") || lower.Contains("repost"))
            return "Repostería y Bases para Pastel";

        return "Abarrotes y General";
    }
}
