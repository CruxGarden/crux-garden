cmake_minimum_required(VERSION 3.21)
project(crux_visit LANGUAGES CXX)
find_package(Qt6 6.8 REQUIRED COMPONENTS Quick WebEngineQuick Network)
qt_standard_project_setup()
option(VISIT_DEVICE "Build the installed TV-only calling client" OFF)
option(VISIT_CHECK "Build the synthetic capture test" OFF)
if(VISIT_DEVICE OR VISIT_CHECK)
    find_package(OpenSSL REQUIRED COMPONENTS Crypto)
endif()
if(VISIT_DEVICE)
    qt_add_executable(crux-tv-call main.cpp RelayTicket.h)
    target_compile_definitions(crux-tv-call PRIVATE VISIT_DEVICE)
    target_link_libraries(crux-tv-call PRIVATE Qt6::Quick Qt6::WebEngineQuick Qt6::Network OpenSSL::Crypto)
    qt_add_resources(crux-tv-call device_ui PREFIX "/" FILES Visit.qml)
    install(TARGETS crux-tv-call RUNTIME DESTINATION libexec/crux-home)
    foreach(asset IN ITEMS visit.html visit.css visit.js face.ttf)
        install(FILES "${CMAKE_CURRENT_SOURCE_DIR}/../../tv-call/${asset}" DESTINATION libexec/crux-home/tv-call)
    endforeach()
endif()

# Never install the synthetic probe or its driver.
qt_add_executable(crux-visit main.cpp)
target_link_libraries(crux-visit PRIVATE Qt6::Quick Qt6::WebEngineQuick Qt6::Network)
qt_add_resources(crux-visit ui PREFIX "/" FILES Visit.qml)

# The automated key presses are confined to a separate test executable.
if(VISIT_CHECK)
    qt_add_executable(check-visit-entry EntryCheck.cpp)
    target_link_libraries(check-visit-entry PRIVATE Qt6::Core)
    qt_add_executable(check-exchange ExchangeCheck.cpp)
    target_link_libraries(check-exchange PRIVATE Qt6::Core Qt6::Network OpenSSL::Crypto)
    find_package(Qt6 REQUIRED COMPONENTS Test)
    qt_add_executable(check-visit main.cpp keys.cpp)
    target_link_libraries(check-visit PRIVATE Qt6::Quick Qt6::WebEngineQuick Qt6::Network Qt6::Test)
    qt_add_resources(check-visit test_ui PREFIX "/" FILES Visit.qml)

    # Two simulated TV processes, controlled via their own stdin. No install rule.
    qt_add_executable(check-tv-pair main.cpp pair-keys.cpp RelayTicket.h)
    target_compile_definitions(check-tv-pair PRIVATE TV_EXCHANGE_LOOPBACK_TEST)
    target_link_libraries(check-tv-pair PRIVATE Qt6::Quick Qt6::WebEngineQuick Qt6::Network Qt6::Test OpenSSL::Crypto)
    qt_add_resources(check-tv-pair pair_ui PREFIX "/" FILES Visit.qml)

    # Same remote and muted media as the loopback probe. Exercise the
    # installed route selection and candidate filter on two isolated links.
    qt_add_executable(check-tv-routed main.cpp pair-keys.cpp RelayTicket.h)
    target_compile_definitions(check-tv-routed PRIVATE TV_EXCHANGE_LOOPBACK_TEST TV_DIRECT_ROUTED_TEST)
    target_link_libraries(check-tv-routed PRIVATE Qt6::Quick Qt6::WebEngineQuick Qt6::Network Qt6::Test OpenSSL::Crypto)
    qt_add_resources(check-tv-routed routed_ui PREFIX "/" FILES Visit.qml)

    # Opt in with the source kit's src directory. The normal standalone
    # WebEngine checks do not depend on the desktop tree or Qt Multimedia.
    if(VISIT_REMOTE_KIT)
        find_package(Qt6 REQUIRED COMPONENTS Multimedia)
        set(home "${CMAKE_CURRENT_SOURCE_DIR}/../../../apps/home-desktop")
        set(garden "${home}/garden-view")
        qt_add_executable(check-tv-remote RemoteCheck.cpp
            "${garden}/VisitLinkSession.h" "${garden}/VisitMicrophone.h" "${garden}/VisitPlayback.h")
        target_include_directories(check-tv-remote PRIVATE "${garden}")
        target_link_libraries(check-tv-remote PRIVATE Qt6::Quick Qt6::Multimedia Qt6::Network Qt6::Test)
        set(remote_ui Remote.qml "${garden}/QuickStart.qml" "${home}/ControlFrost.qml" "${garden}/VisitLink.qml"
            "${garden}/RouteBar.qml" "${garden}/LocationUrl.qml"
            "${home}/navigation/RouteMotion.qml" "${home}/navigation/RouteTransition.qml"
            "${VISIT_REMOTE_KIT}/tv/Palettes.js")
        foreach(file IN LISTS remote_ui)
            get_filename_component(name "${file}" NAME)
            set_source_files_properties("${file}" PROPERTIES QT_RESOURCE_ALIAS "${name}")
        endforeach()
        qt_add_resources(check-tv-remote remote_scene PREFIX "/" FILES ${remote_ui})
    endif()
endif()
