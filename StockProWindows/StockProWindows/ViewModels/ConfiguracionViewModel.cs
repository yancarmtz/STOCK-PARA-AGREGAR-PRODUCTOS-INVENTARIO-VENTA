using System.Collections.ObjectModel;
using System.Globalization;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.EntityFrameworkCore;
using StockProWindows.Data;
using StockProWindows.Models;

namespace StockProWindows.ViewModels;

public partial class ConfiguracionViewModel : ObservableObject
{
    private readonly AppDbContext _db;

    [ObservableProperty]
    private string nombreEmpresa = "StockPro Windows";

    [ObservableProperty]
    private string rfc = string.Empty;

    [ObservableProperty]
    private string telefono = string.Empty;

    [ObservableProperty]
    private string direccion = string.Empty;

    [ObservableProperty]
    private string mensajeTicket = "¡Gracias por su compra! Visítenos nuevamente.";

    [ObservableProperty]
    private string ivaPorcentajeTexto = "16";

    // Usuarios CRUD
    public IReadOnlyList<string> RolesDisponibles { get; } = ["Administrador", "Cajero", "Almacenista"];

    [ObservableProperty]
    private int usuarioEditandoId;

    [ObservableProperty]
    private string usuarioNombre = string.Empty;

    [ObservableProperty]
    private string usuarioLogin = string.Empty;

    [ObservableProperty]
    private string usuarioRol = "Cajero";

    [ObservableProperty]
    private string mensajeEstado = string.Empty;

    [ObservableProperty]
    private bool esErrorEstado;

    public ObservableCollection<Usuario> Usuarios { get; } = [];

    public ConfiguracionViewModel(AppDbContext db)
    {
        _db = db;
    }

    public async Task CargarAsync()
    {
        try
        {
            var cfg = await _db.ConfiguracionNegocio.AsNoTracking().FirstOrDefaultAsync();
            if (cfg is not null)
            {
                NombreEmpresa = cfg.NombreEmpresa;
                Rfc = cfg.Rfc;
                Telefono = cfg.Telefono;
                Direccion = cfg.Direccion;
                MensajeTicket = cfg.MensajeTicket;
                IvaPorcentajeTexto = cfg.IvaPorcentaje.ToString("0.##", CultureInfo.InvariantCulture);
            }

            var users = await _db.Usuarios.OrderBy(u => u.Nombre).AsNoTracking().ToListAsync();
            Usuarios.Clear();
            foreach (var u in users)
                Usuarios.Add(u);
        }
        catch
        {
            // Tabla pendiente de inicialización
        }
    }

    [RelayCommand]
    public async Task GuardarConfiguracionAsync()
    {
        string cleanIva = IvaPorcentajeTexto.Replace("%", "").Replace(",", ".").Trim();
        if (!decimal.TryParse(cleanIva, NumberStyles.Any, CultureInfo.InvariantCulture, out decimal iva) || iva < 0m)
            iva = 16m;

        var cfg = await _db.ConfiguracionNegocio.FirstOrDefaultAsync();
        if (cfg is null)
        {
            cfg = new ConfiguracionNegocio();
            _db.ConfiguracionNegocio.Add(cfg);
        }

        cfg.NombreEmpresa = string.IsNullOrWhiteSpace(NombreEmpresa) ? "StockPro Windows" : NombreEmpresa.Trim();
        cfg.Rfc = Rfc.Trim().ToUpperInvariant();
        cfg.Telefono = Telefono.Trim();
        cfg.Direccion = Direccion.Trim();
        cfg.MensajeTicket = MensajeTicket.Trim();
        cfg.IvaPorcentaje = iva;

        await _db.SaveChangesAsync();
        MensajeEstado = "Configuración del negocio y tickets guardada en SQLite.";
        EsErrorEstado = false;
    }

    [RelayCommand]
    public async Task GuardarUsuarioAsync()
    {
        if (string.IsNullOrWhiteSpace(UsuarioNombre) || string.IsNullOrWhiteSpace(UsuarioLogin))
        {
            MensajeEstado = "El nombre y usuario de acceso son obligatorios.";
            EsErrorEstado = true;
            return;
        }

        string loginClean = UsuarioLogin.Trim().ToLowerInvariant();
        if (UsuarioEditandoId == 0)
        {
            _db.Usuarios.Add(new Usuario
            {
                Nombre = UsuarioNombre.Trim(),
                NombreUsuario = loginClean,
                Rol = string.IsNullOrWhiteSpace(UsuarioRol) ? "Cajero" : UsuarioRol,
                Activo = true
            });
            MensajeEstado = $"Usuario '@{loginClean}' registrado.";
        }
        else
        {
            var existing = await _db.Usuarios.FirstOrDefaultAsync(u => u.Id == UsuarioEditandoId);
            if (existing is not null)
            {
                existing.Nombre = UsuarioNombre.Trim();
                existing.NombreUsuario = loginClean;
                existing.Rol = string.IsNullOrWhiteSpace(UsuarioRol) ? "Cajero" : UsuarioRol;
                MensajeEstado = $"Usuario '@{loginClean}' actualizado.";
            }
        }

        await _db.SaveChangesAsync();
        EsErrorEstado = false;
        LimpiarUsuario();
        await CargarAsync();
    }

    [RelayCommand]
    public void EditarUsuario(Usuario? usuario)
    {
        if (usuario is null) return;
        UsuarioEditandoId = usuario.Id;
        UsuarioNombre = usuario.Nombre;
        UsuarioLogin = usuario.NombreUsuario;
        UsuarioRol = usuario.Rol;
        MensajeEstado = $"Editando usuario: {usuario.Nombre}";
        EsErrorEstado = false;
    }

    [RelayCommand]
    public async Task EliminarUsuarioAsync(Usuario? usuario)
    {
        if (usuario is null) return;
        if (Usuarios.Count <= 1)
        {
            MensajeEstado = "Debe existir al menos un usuario registrado en el sistema.";
            EsErrorEstado = true;
            return;
        }

        var confirm = global::System.Windows.MessageBox.Show(
            $"¿Eliminar al usuario '{usuario.Nombre}' (@{usuario.NombreUsuario})?",
            "Confirmar eliminación",
            global::System.Windows.MessageBoxButton.YesNo,
            global::System.Windows.MessageBoxImage.Warning);
        if (confirm != global::System.Windows.MessageBoxResult.Yes) return;

        var entity = await _db.Usuarios.FirstOrDefaultAsync(u => u.Id == usuario.Id);
        if (entity is not null)
        {
            _db.Usuarios.Remove(entity);
            await _db.SaveChangesAsync();
            if (UsuarioEditandoId == usuario.Id) LimpiarUsuario();
            MensajeEstado = "Usuario eliminado.";
            EsErrorEstado = false;
            await CargarAsync();
        }
    }

    [RelayCommand]
    public void LimpiarUsuario()
    {
        UsuarioEditandoId = 0;
        UsuarioNombre = string.Empty;
        UsuarioLogin = string.Empty;
        UsuarioRol = "Cajero";
    }
}
